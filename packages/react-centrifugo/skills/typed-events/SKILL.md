---
name: typed-events
description: >
  Use when typing Centrifugo publications in React with react-centrifugo:
  declaring a payload type, validating payloads from the server, handling
  several event types sent on one channel, writing the decoder that reads
  your server's envelope, and generating a named hook per event with
  simulcast-codegen. Not for subscription lifecycle or channel status
  (subscribe-to-channels).
metadata:
  purpose: >
    Teach how to type publications from one event map and a decoder
    instead of casting data in handlers: an explicit generic only declares
    the wire type, parse validates it, Centrifugo publications need a decode
    function because they carry no event name, and generated hooks keep the
    map's channel and payload constraints.
  type: framework
  framework: react
  library: react-centrifugo
  library_version: "0.3.0"
sources:
  - src/index.ts
  - src/hooks/hooks.test.tsx
  - priemskiyyy/react-centrifugo:docs/typed-events.md
  - priemskiyyy/react-centrifugo:docs/codegen.md
  - priemskiyyy/react-centrifugo:docs/getting-started.md
  - priemskiyyy/react-centrifugo:examples/react/realtime.config.json
requires:
  - centrifuge-provider
  - subscribe-to-channels
---

# Typed events with react-centrifugo

Read centrifuge-provider and subscribe-to-channels first: typed event hooks are `useChannel` underneath, with the same sharing, cleanup and `enabled` option. `createChannelEventHooks` is re-exported from `@priemskiyyy/simulcast-react`.

## Rules

- Describe every event once in an event map, and create `useChannelEvent` once at module level with a `decode` function. See Setup.
- Validate payloads you do not control with `parse`; a generic only declares the type. See "Validate payloads at runtime with `parse`".
- Never switch on a type field and cast inside `useChannel`. See "Handle one event with its payload type".
- Commit generated hooks and run `simulcast-codegen check` in CI. See "Generate a named hook per event".

## Setup

Describe every event once: the channels it arrives on and the payload it carries.

```ts
// src/realtime/events.ts
export type Message = { id: string; text: string };

export type Events = {
  "message.created": {
    channel: `rooms:${string}`;
    payload: Message;
  };
  "presence.changed": {
    channel: `rooms:${string}`;
    payload: { online: number };
  };
};
```

Create the hook once, at module level, with a decoder for your envelope:

```ts
// src/realtime/useChannelEvent.ts
import { createChannelEventHooks } from "react-centrifugo";
import type { Events } from "src/realtime/events";

export const { useChannelEvent } = createChannelEventHooks<Events>({
  decode: ({ data }) => {
    if (typeof data !== "object" || data === null) {
      return null;
    }

    if (!("name" in data) || typeof data.name !== "string") {
      return null;
    }

    if (!("body" in data)) {
      return null;
    }

    return { eventType: data.name, payload: data.body };
  },
});
```

- Centrifugo publications carry no event name, so the decoder is required.
- It receives the whole publication, `{ data, native }`, and returns `{ eventType, payload }`, or `null` to ignore the publication.
- This one reads `{ "name": "message.created", "body": { ... } }`. Match your server's envelope.

## Core Patterns

### Handle one event with its payload type

Use `useChannelEvent` whenever a channel carries more than one event type.

```tsx
import { useState } from "react";
import type { Message } from "src/realtime/events";
import { useChannelEvent } from "src/realtime/useChannelEvent";

type RoomMessagesProps = { roomId: string };

export const RoomMessages = ({ roomId }: RoomMessagesProps) => {
  const [messages, setMessages] = useState<Message[]>([]);

  useChannelEvent(`rooms:${roomId}`, "message.created", (message) => {
    setMessages((current) => [...current, message]);
  });

  return (
    <ul>
      {messages.map((message) => (
        <li key={message.id}>{message.text}</li>
      ))}
    </ul>
  );
};
```

- The payload type comes from the map.
- The channel must match the event's `channel` type, so `useChannelEvent("billing", "message.created", ...)` is a compile error.
- Listeners for different events on the same channel share one native subscription.
- The handler's second argument is the publication, as with `useChannel`.

### Validate payloads at runtime with `parse`

Use `parse` for payloads that arrive from outside your control.

```tsx
import type { Message } from "src/realtime/events";
import { useChannelEvent } from "src/realtime/useChannelEvent";

const parseMessage = (data: unknown): Message => {
  if (
    typeof data !== "object" ||
    data === null ||
    !("id" in data) ||
    typeof data.id !== "string" ||
    !("text" in data) ||
    typeof data.text !== "string"
  ) {
    throw new Error("Invalid message.created payload");
  }

  return { id: data.id, text: data.text };
};

type MessageCounterProps = {
  roomId: string;
  onMessage: (message: Message) => void;
};

export const MessageCounter = ({ roomId, onMessage }: MessageCounterProps) => {
  useChannelEvent(`rooms:${roomId}`, "message.created", onMessage, {
    parse: parseMessage,
  });

  return null;
};
```

- `parse` runs only for publications whose decoded event matches.
- It must return that event's payload type, so validation cannot drift from the map.
- A schema library's parse function works the same way: `parse: messageSchema.parse`.
- A throwing parser is reported like a throwing handler, and skips that publication for this consumer only.

### Type a single-payload channel without a map

Use `useChannel` with `parse` when a channel carries one payload shape.

```tsx
import { useChannel } from "react-centrifugo";

const parseCount = (data: unknown) => {
  if (typeof data !== "number") {
    throw new Error("Expected a number");
  }

  return data;
};

type VisitorCountProps = {
  onCount: (count: number) => void;
};

export const VisitorCount = ({ onCount }: VisitorCountProps) => {
  useChannel("visitors", onCount, { parse: parseCount });

  return null;
};
```

- `useChannel<T>(channel, handler)` declares the wire type and validates nothing.
- `parse` validates, and its return type is inferred. Supplying both requires them to agree.
- Use the generic for trusted payloads and `parse` at trust boundaries.

### Generate a named hook per event

Use simulcast-codegen when you want one hook per event, such as `useMessageCreated`.

```sh
pnpm add -D @priemskiyyy/simulcast-codegen typescript
```

```json
{
  "$schema": "./node_modules/@priemskiyyy/simulcast-codegen/config.schema.json",
  "events": { "file": "src/realtime/events.ts", "type": "Events" },
  "dispatcher": {
    "file": "src/realtime/useChannelEvent.ts",
    "export": "useChannelEvent"
  },
  "output": "src/hooks/generated",
  "runtime": "react-centrifugo"
}
```

```sh
simulcast-codegen generate
simulcast-codegen check
```

- `message.created` becomes `useMessageCreated(channel, handler, options)` with the same channel and payload constraints. Rename a hook with `"hookNames": { "message.created": "useNewMessage" }`.
- Payload types reference the map, so editing `Message` needs no regeneration, while adding or renaming an event does. Set `runtime` to `react-centrifugo` so generated files import their types from this package.
- Commit the output directory with its `.simulcast-codegen.json` manifest. Run `check` in CI before typechecking: it exits 1 when files are stale. Use `watch` while editing.
- Codegen needs Node `>=22.18` and TypeScript `>=5.8 <6`.

## Common Mistakes

### HIGH: Creating event hooks without a decoder

Wrong:

```ts
import { createChannelEventHooks } from "react-centrifugo";
import type { Events } from "src/realtime/events";

export const { useChannelEvent } = createChannelEventHooks<Events>();
```

Correct:

```ts
import { createChannelEventHooks } from "react-centrifugo";
import type { Events } from "src/realtime/events";

export const { useChannelEvent } = createChannelEventHooks<Events>({
  decode: ({ data }) => {
    if (typeof data !== "object" || data === null) {
      return null;
    }

    if (!("name" in data) || typeof data.name !== "string") {
      return null;
    }

    if (!("body" in data)) {
      return null;
    }

    return { eventType: data.name, payload: data.body };
  },
});
```

Without `decode` the default decoder uses the provider's event name, which Centrifugo publications never have. Every publication is ignored and no handler ever runs, with no error. Source: docs/typed-events.md#write-the-decoder.

### HIGH: Decoding `data` as if it were the publication's payload

Wrong:

```ts expect-error=TS2339
import { createChannelEventHooks } from "react-centrifugo";
import type { Events } from "src/realtime/events";

export const { useChannelEvent } = createChannelEventHooks<Events>({
  decode: (data) => {
    if (!("name" in data)) {
      return null;
    }

    return { eventType: data.name, payload: data.body };
  },
});
```

Correct:

```ts
import { createChannelEventHooks } from "react-centrifugo";
import type { Events } from "src/realtime/events";

export const { useChannelEvent } = createChannelEventHooks<Events>({
  decode: ({ data }) => {
    if (typeof data !== "object" || data === null) {
      return null;
    }

    if (!("name" in data) || typeof data.name !== "string") {
      return null;
    }

    if (!("body" in data)) {
      return null;
    }

    return { eventType: data.name, payload: data.body };
  },
});
```

A decoder written against 0.2 treats the publication `{ data, native }` as the envelope, so its fields are never found, and TypeScript reports TS2339 for `data.body`. The decoder receives the publication; destructure `data`. Source: CHANGELOG.md.

### HIGH: Switching on a type field and casting in `useChannel`

Wrong:

```tsx
import { useChannel } from "react-centrifugo";

useChannel("rooms:demo", (data) => {
  if ((data as Envelope).name === "message.created") {
    onMessage((data as Envelope).body as Message);
  }
});
```

Correct:

```tsx
import type { Message } from "src/realtime/events";
import { useChannelEvent } from "src/realtime/useChannelEvent";

type DemoMessagesProps = { onMessage: (message: Message) => void };

export const DemoMessages = ({ onMessage }: DemoMessagesProps) => {
  useChannelEvent("rooms:demo", "message.created", onMessage);

  return null;
};
```

The cast repeats the map by hand, loses the channel check and trusts the payload blindly. Declare the event map and use `useChannelEvent`. Source: docs/typed-events.md.

### HIGH: Treating the generic as validation

Wrong:

```tsx
import { useChannel } from "react-centrifugo";

useChannel<Message>("rooms:demo", onMessage);
```

Correct:

```tsx
import { useChannel } from "react-centrifugo";
import type { Message } from "src/realtime/events";

const parseMessage = (data: unknown): Message => {
  if (
    typeof data !== "object" ||
    data === null ||
    !("id" in data) ||
    typeof data.id !== "string" ||
    !("text" in data) ||
    typeof data.text !== "string"
  ) {
    throw new Error("Invalid message payload");
  }

  return { id: data.id, text: data.text };
};

type CheckedMessagesProps = { onMessage: (message: Message) => void };

export const CheckedMessages = ({ onMessage }: CheckedMessagesProps) => {
  useChannel("rooms:demo", onMessage, { parse: parseMessage });

  return null;
};
```

The generic accepts whatever the server sends, so a malformed payload reaches the handler typed as `Message`. Use `parse` for data you do not control. Source: docs/getting-started.md#type-the-payload.

### MEDIUM: Calling `createChannelEventHooks` inside a component

It builds a new hook on every render. Call it once in a module and export `useChannelEvent`. Source: docs/typed-events.md.

### MEDIUM: Generating without `runtime`, or editing generated files

Without `"runtime": "react-centrifugo"`, generated hooks import from the generator's default binding, `@priemskiyyy/simulcast-react`, instead of this package. The next `generate` overwrites an edited hook, and fails with `CodegenFailure` when a file it would write or remove lacks the generated header. Change the map or `hookNames` and regenerate instead. Source: docs/codegen.md.

## Completion

- Search handlers for `as` casts on `data`. Expect none; add the event to the map and handle it with `useChannelEvent`.
- Run `tsc`. Expect typed payloads in every handler; a payload typed `unknown` means the event is missing from the map.
- Publish an envelope with an unknown name. Expect no handler to run; a handler that runs means the decoder accepts too much.
- Publish a known event. Expect only that event's handlers to run; nothing running means the decoder misreads your envelope.
- Run `simulcast-codegen check` in CI after `generate`, when codegen is used. Expect exit code 0; exit code 1 means the generated files are stale, so run `generate` and commit.
