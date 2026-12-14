import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// Compiles every `ts` and `tsx` fence in the documentation and the skills
// against the built package, so an example cannot drift from the API it shows.
// Intent's validator cannot do this: it compiles the package's `src` without
// the `src/*` paths, so every export it sees is `any`. The fence properties are
// Intent's: `no-check` skips a fence, and `expect-error` or
// `expect-error=TS2339` requires it to fail with those codes.
//
// An `any` client also turns the registered native types into `unknown`, so a
// whole example that reads them must carry `no-check` for Intent. Marking it
// `<!-- snippet: check -->` on the line before keeps it checked here.

const workspace = fileURLToPath(new URL("..", import.meta.url));
const output = path.join(workspace, ".artifacts", "snippets");
const CHECK = "<!-- snippet: check -->";

const entryName = (packageName, subpath) => {
  if (subpath === ".") {
    return packageName;
  }

  return `${packageName}/${subpath.slice("./".length)}`;
};

const packages = readdirSync(path.join(workspace, "packages")).filter(
  (directory) =>
    existsSync(path.join(workspace, "packages", directory, "package.json")),
);

const entries = Object.fromEntries(
  packages.flatMap((directory) => {
    const manifest = JSON.parse(
      readFileSync(
        path.join(workspace, "packages", directory, "package.json"),
        "utf8",
      ),
    );

    return Object.entries(manifest.exports ?? {}).flatMap(
      ([subpath, target]) => {
        if (typeof target?.types !== "string") {
          return [];
        }

        return [
          [
            entryName(manifest.name, subpath),
            [path.join(workspace, "packages", directory, target.types)],
          ],
        ];
      },
    );
  }),
);

const listMarkdown = (directory) =>
  readdirSync(path.join(workspace, directory), { withFileTypes: true }).flatMap(
    (entry) => {
      const relative = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        const skipped = ["node_modules", "dist", ".vitepress", ".artifacts"];

        return skipped.includes(entry.name) ? [] : listMarkdown(relative);
      }

      return entry.name.endsWith(".md") ? [relative] : [];
    },
  );

const files = [
  "README.md",
  ...listMarkdown("docs"),
  ...packages.flatMap((directory) => {
    const readme = path.join("packages", directory, "README.md");
    const skills = path.join("packages", directory, "skills");

    return [
      ...(existsSync(path.join(workspace, readme)) ? [readme] : []),
      ...(existsSync(path.join(workspace, skills)) ? listMarkdown(skills) : []),
    ];
  }),
];

const snippets = [];
let skipped = 0;

for (const file of files) {
  const lines = readFileSync(path.join(workspace, file), "utf8").split("\n");
  let open = null;

  for (const [index, line] of lines.entries()) {
    if (open === null) {
      const fence = line.match(/^```(tsx?)(?:\s+(.*))?$/);

      if (fence === null) {
        continue;
      }

      const properties = (fence[2] ?? "").split(/\s+/);
      const before = lines
        .slice(0, index)
        .findLast((text) => text.trim() !== "");
      const expectError = properties
        .map((property) =>
          property.match(/^expect-error(?:="?(TS\d+(?:,TS\d+)*)"?)?$/),
        )
        .find((match) => match !== null);

      open = {
        file,
        line: index + 1,
        extension: fence[1],
        skipped: properties.includes("no-check") && before?.trim() !== CHECK,
        expectedErrors:
          expectError === undefined ? null : (expectError[1]?.split(",") ?? []),
        body: [],
      };
      continue;
    }

    if (line.startsWith("```")) {
      if (open.skipped) {
        skipped += 1;
      } else {
        snippets.push(open);
      }

      open = null;
      continue;
    }

    open.body.push(line);
  }
}

rmSync(output, { recursive: true, force: true });
mkdirSync(output, { recursive: true });

for (const snippet of snippets) {
  const slug = snippet.file.replace(/[^a-zA-Z0-9]+/g, "_");

  snippet.path = path.join(
    output,
    `${slug}__L${snippet.line}.${snippet.extension}`,
  );
  writeFileSync(
    snippet.path,
    `// ${snippet.file}:${snippet.line}\n${snippet.body.join("\n")}\nexport {};\n`,
  );
}

const declarations = ["ambient", "modules"].map((name) => {
  const declaration = path.join(output, `${name}.d.ts`);

  writeFileSync(
    declaration,
    readFileSync(
      path.join(workspace, "scripts", `snippets.${name}.d.ts`),
      "utf8",
    ),
  );

  return declaration;
});

// ESLint bans the interface that declaration merging needs, so the generated
// copy carries the registration every skill tells the application to add.
writeFileSync(
  declarations[0],
  `
declare module "@priemskiyyy/simulcast-react" {
  interface Register {
    client: import("react-centrifugo").CentrifugeRealtimeClient;
  }
}
`,
  { flag: "a" },
);

const program = ts.createProgram({
  rootNames: [...snippets.map((snippet) => snippet.path), ...declarations],
  options: {
    target: ts.ScriptTarget.ES2022,
    lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    strict: true,
    noUncheckedIndexedAccess: true,
    exactOptionalPropertyTypes: true,
    verbatimModuleSyntax: true,
    skipLibCheck: true,
    noEmit: true,
    types: ["node", "vite/client"],
    paths: entries,
  },
});

const diagnostics = ts.getPreEmitDiagnostics(program);
const failures = [];

const locate = (diagnostic) => {
  const snippet = snippets.find(
    (candidate) => candidate.path === diagnostic.file?.fileName,
  );

  if (snippet === undefined) {
    return diagnostic.file?.fileName ?? "tsc";
  }

  const { line } = diagnostic.file.getLineAndCharacterOfPosition(
    diagnostic.start ?? 0,
  );

  // Line 0 of the generated file is the `// file:line` header.
  return `${snippet.file}:${snippet.line + line}`;
};

const describe = (diagnostic) =>
  `${locate(diagnostic)}: TS${diagnostic.code} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n")}`;

for (const diagnostic of diagnostics) {
  const snippet = snippets.find(
    (candidate) => candidate.path === diagnostic.file?.fileName,
  );

  if (snippet === undefined || snippet.expectedErrors === null) {
    failures.push(describe(diagnostic));
  }
}

for (const snippet of snippets) {
  if (snippet.expectedErrors === null) {
    continue;
  }

  const reported = new Set(
    diagnostics
      .filter((diagnostic) => diagnostic.file?.fileName === snippet.path)
      .map((diagnostic) => `TS${diagnostic.code}`),
  );
  const isExpected =
    reported.size > 0 &&
    snippet.expectedErrors.every((code) => reported.has(code));

  if (!isExpected) {
    failures.push(
      `${snippet.file}:${snippet.line}: expected ${snippet.expectedErrors.join(", ") || "an error"}, but got ${[...reported].join(", ") || "none"}`,
    );
  }
}

if (failures.length > 0) {
  process.stderr.write(`${failures.join("\n")}\n`);
  process.stderr.write(
    `\nSome of the ${snippets.length} snippets do not compile as marked.\n`,
  );
  process.exit(1);
}

process.stdout.write(
  `${snippets.length} snippets compile as marked across ${files.length} files. ${skipped} marked no-check skipped.\n`,
);
