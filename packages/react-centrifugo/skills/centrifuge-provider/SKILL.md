---
name: centrifuge-provider
description: >
  Use when adding Centrifugo realtime to a React or React Native app with
  react-centrifugo: mounting one CentrifugeProvider at the root, choosing
  session.id and session.enabled for sign-in, sign-out and account switches,
  changing the endpoint or options of a running client, registering
  CentrifugeRealtimeClient so publication.native is typed, server rendering,
  Next.js client components, React Native, tests that render realtime
  components, and the simulcast devtools panel. Not for tokens
  (realtime-authentication) or channel hooks (subscribe-to-channels).
metadata:
  purpose: >
    Teach that CentrifugeProvider owns the only Centrifugo client and
    its lifecycle: one provider at the root, sessions keyed by session.id and
    released with session.enabled, configuration read once per session, and
    the client type registered once instead of casting native values.
  type: framework
  framework: react
  library: react-centrifugo
  library_version: "0.3.0"
sources:
  - src/context/CentrifugeProvider.tsx
  - src/types/CentrifugeConfiguration.ts
  - src/context/RealtimeClientContext.ts
  - src/hooks/internal/useRealtimeClient.ts
  - src/utils/createCentrifugoAdapter.ts
  - priemskiyyy/react-centrifugo:docs/getting-started.md
  - priemskiyyy/react-centrifugo:docs/configuration.md
  - priemskiyyy/react-centrifugo:docs/hooks.md
  - priemskiyyy/react-centrifugo:docs/server-rendering.md
  - priemskiyyy/react-centrifugo:docs/devtools.md
requires: []
---

# Set up react-centrifugo

Every other react-centrifugo skill assumes this setup. `CentrifugeProvider` builds the Centrifugo client from one `configuration` object, connects it in an effect, and releases it. Components never create, connect or disconnect a client: they call hooks, and the hooks follow whatever session the provider currently holds.

## Setup

```sh
pnpm add react-centrifugo centrifuge react
```

React `>=19.2 <20` and `centrifuge` `>=5.7.2 <6` are peer dependencies. The package is ESM, runs on React Native, and has no React DOM dependency.

```tsx
// src/RealtimeRoot.tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

type RealtimeRootProps = {
  accountId: string | null;
  children: ReactNode;
};

export const RealtimeRoot = ({ accountId, children }: RealtimeRootProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: accountId ?? "signed-out", enabled: accountId !== null },
      transport: "wss://realtime.example.com/connection/websocket",
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

Mount it once, above the router and every component that uses a realtime hook. `transport` and `options` go to the `Centrifuge` constructor unchanged, so anything that constructor accepts works. Tokens belong in `options` and `getSubscriptionOptions`; see realtime-authentication.

Register the client type once, in a file the TypeScript program includes:

```ts no-check
// src/realtime/register.ts
import type { CentrifugeRealtimeClient } from "react-centrifugo";

declare module "@priemskiyyy/simulcast-react" {
  interface Register {
    client: CentrifugeRealtimeClient;
  }
}
```

The channel hooks are re-exported from `@priemskiyyy/simulcast-react`, so the augmentation targets that module. With it, a publication's `native` is Centrifugo's `PublicationContext` instead of `unknown`; nothing changes at runtime. The module has to resolve from your source: with pnpm, add `@priemskiyyy/simulcast-react` in the range react-centrifugo uses (`>=0.4.0 <0.5`) as a direct dependency, or TypeScript reports TS2664 "Invalid module name in augmentation". Declaration merging needs `interface`, so a lint rule that bans interfaces needs an exception on that line.

## Core Patterns

### Know what the session controls

| You change                       | The provider                                                                                                                             |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| mount                            | builds a client from this render's configuration and connects it in an effect                                                            |
| `session.id`                     | disconnects the old client, removes its subscriptions, builds a new client and reattaches every channel that still has consumers         |
| `session.enabled` to `false`     | disconnects and removes subscriptions; hooks fall back to `disconnected`, `detached` and `null`, and keep their registrations            |
| `session.enabled` back to `true` | connects a fresh `Centrifuge` instance built from the configuration captured when the current `session.id` began                         |
| a new `configuration` object     | nothing: `transport`, `options` and `getSubscriptionOptions` are read when the client is built, on mount and on each `session.id` change |

Children stay mounted through all of these, so their state survives an account switch. That is why the session is a prop and not a React `key`.

### Put everything that must rebuild the client into `session.id`

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

type RegionalRealtimeProps = {
  accountId: string;
  endpoint: string;
  children: ReactNode;
};

export const RegionalRealtime = ({
  accountId,
  endpoint,
  children,
}: RegionalRealtimeProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: `${accountId}@${endpoint}` },
      transport: endpoint,
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

A new endpoint, a new account or new static options only reach Centrifugo with a new client, so derive `session.id` from them. Credentials that change during a session are read through callbacks instead; see realtime-authentication.

### Reach the native client through `useCentrifuge`

```tsx
import { useCentrifuge } from "react-centrifugo";

type SendButtonProps = { room: string };

export const SendButton = ({ room }: SendButtonProps) => {
  const client = useCentrifuge();

  const send = () => {
    client?.publish(room, { text: "hello" }).catch(reportError);
  };

  return (
    <button type="button" disabled={client === null} onClick={send}>
      Send
    </button>
  );
};
```

`useCentrifuge()` returns the current `Centrifuge` or `null` before the session starts, on the server, during the first hydration render and while the session is disabled. It changes when the client is built, replaced or released, not on reconnects. Use it for `publish`, `history`, `presence` and `rpc` (presence-and-history); leave `connect`, `disconnect`, `newSubscription` and `removeSubscription` to the provider and the hooks.

### Render on the server and in Next.js

Server rendering opens no socket: the connecting effect never runs, `useConnectionState` reads `disconnected`, `useChannelStatus` reads `detached`, `useCentrifuge` reads `null`, and `useChannel` callbacks do not run. Hydration starts from the same values, so markup matches, and the connection starts after mount.

The bundle keeps `"use client"`. Configuration with functions (`options.getToken`, `getSubscriptionOptions`) cannot cross from a server component to a client component, so wrap the provider in your own client component:

```tsx
// src/RealtimeBoundary.tsx
"use client";

import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

const getConnectionToken = async () => {
  const response = await fetch("/api/realtime/token", { method: "POST" });
  const body: unknown = await response.json();

  if (
    typeof body !== "object" ||
    body === null ||
    !("token" in body) ||
    typeof body.token !== "string"
  ) {
    throw new Error("The token endpoint returned no token");
  }

  return body.token;
};

type RealtimeBoundaryProps = {
  accountId: string;
  children: ReactNode;
};

export const RealtimeBoundary = ({
  accountId,
  children,
}: RealtimeBoundaryProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: accountId },
      transport: "wss://realtime.example.com/connection/websocket",
      options: { getToken: getConnectionToken },
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

React Native and Expo use the same package; Centrifuge uses the platform `WebSocket`, so no transport option is needed.

### Render realtime components in tests

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

type OfflineRealtimeProps = { children: ReactNode };

export const OfflineRealtime = ({ children }: OfflineRealtimeProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: "test", enabled: false },
      transport: "ws://localhost:8000/connection/websocket",
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

Every hook throws without a provider: react-centrifugo's own hooks with "react-centrifugo hooks must be used within a CentrifugeProvider.", the re-exported channel hooks with "Simulcast hooks must be used within a RealtimeProvider.". A disabled session renders the inactive values and opens no socket.

### Inspect channels in development

```tsx
// src/RealtimeInspector.tsx
import { SimulcastDevtools } from "@priemskiyyy/simulcast-devtools/react";

export const RealtimeInspector = () => (
  <SimulcastDevtools initialIsOpen maxEvents={200} />
);
```

Install `@priemskiyyy/simulcast-devtools` as a dev dependency and render the panel inside `CentrifugeProvider`, behind your bundler's development flag so production bundles drop it: with Vite, `{import.meta.env.DEV ? <RealtimeInspector /> : null}`. It shows the connection, every channel with its state, listener counts and last error, and an event timeline; it never subscribes to a channel or keeps one alive. Under Strict Mode the first milliseconds show a session start, end and start again: that is React's double effect, not a reconnect.

## Common Mistakes

### HIGH: Creating a Centrifuge client yourself

Wrong:

```tsx
import { Centrifuge } from "centrifuge";
import { useEffect } from "react";

export const LiveCounter = () => {
  useEffect(() => {
    const client = new Centrifuge(
      "wss://realtime.example.com/connection/websocket",
    );
    client.connect();
  }, []);

  return null;
};
```

Correct: mount `CentrifugeProvider` once and read the client with `useCentrifuge()`. The extra client opens a second socket the hooks never see, shares no subscriptions with them, and here is never disconnected. Source: docs/hooks.md#usecentrifuge.

### HIGH: A provider per page, route or feature

Each `CentrifugeProvider` builds its own client and socket, channels are shared only among hooks under the same provider, and navigating between routes disconnects one client and connects another. Mount one provider at the app root, above the router. Source: src/context/CentrifugeProvider.tsx.

### HIGH: An unstable `session.id`

`session: { id: crypto.randomUUID() }` or any value that differs between renders builds a new client on every render, which reconnects and resubscribes everything each time. Derive it from what should rebuild the client: the account, the endpoint, a tenant. Source: src/context/CentrifugeProvider.tsx.

### HIGH: Expecting a running client to pick up new configuration

Passing a new `transport`, `options` or `getSubscriptionOptions` changes nothing until `session.id` changes; toggling `enabled` reconnects with the configuration captured for the current id. Put what must change into `session.id`, and read rotating credentials inside callbacks. Source: docs/configuration.md#when-configuration-is-read.

### HIGH: Reconnecting with a `key` or driving the client directly

`<CentrifugeProvider key={accountId}>` remounts the whole subtree and drops component state; `client.disconnect()` on sign-out stops the client without telling the provider: hooks still count as consumers, and nothing reconnects until `session.id` changes or `session.enabled` goes from `false` to `true`. Change `session.id` for a new account and set `session.enabled` to `false` to sign out. Source: docs/configuration.md#sessions, docs/hooks.md#usecentrifuge.

### MEDIUM: Casting `publication.native` instead of registering

`publication.native as PublicationContext` repeats a type the registration gives every hook. Add the `Register` augmentation once; if it fails with TS2664 under pnpm, add `@priemskiyyy/simulcast-react` as a direct dependency. Source: docs/hooks.md#native-types.

### MEDIUM: Using the native client before the session exists

`useCentrifuge()` is `null` on the server, in the first hydration render and while disabled; `client.publish(...)` without a guard throws there. Guard with `client === null` or optional chaining, and list `client` in the dependencies of effects that use it. Source: docs/server-rendering.md.

## Completion

- The app tree has exactly one `CentrifugeProvider`, and no application file calls `new Centrifuge(`.
- The browser's network panel shows one WebSocket per tab (Strict Mode in development: one opened, closed and reopened).
- Switching accounts shows one disconnect and one connect without remounting the page; signing out closes the socket and `useConnectionState()` reads `disconnected`.
- `publication.native.offset` type-checks without a cast.
