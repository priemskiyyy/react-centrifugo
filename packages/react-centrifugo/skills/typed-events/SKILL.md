---
name: typed-events
description: >
  Use when typing Centrifugo publications in React with react-centrifugo:
  declaring a payload type on useChannel versus validating with parse,
  several event types multiplexed on one channel with an event map,
  createChannelEventHooks and the decode function Centrifugo envelopes need,
  channel types enforced per event, and generating named hooks such as
  useMessageCreated with @priemskiyyy/simulcast-codegen (runtime
  react-centrifugo, generate, check, watch). Not for subscription lifecycle
  or channel status (subscribe-to-channels).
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

Centrifugo publications carry no event name, so the decoder is required: it receives the whole publication (`{ data, native }`) and returns `{ eventType, payload }`, or `null` to ignore the publication. This one reads `{ "name": "message.created", "body": { ... } }`; match your server's envelope.

## Core Patterns

### Handle one event with its payload type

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

The payload type comes from the map, and the channel must match the event's `channel` type: `useChannelEvent("billing", "message.created", ...)` is a compile error. Listeners for different events on the same channel share one native subscription. The handler's second argument is the publication, as with `useChannel`.

### Validate payloads at runtime with `parse`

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

`parse` runs only for publications whose decoded event matches, and must return that event's payload type, so validation cannot drift from the map. A schema library's parse function works the same way (`parse: messageSchema.parse`). A throwing parser is reported like a throwing handler and skips that publication for this consumer only.

### Type a single-payload channel without a map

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

`useChannel<T>(channel, handler)` declares the wire type and validates nothing; `parse` validates and its return type is inferred. Supplying both requires them to agree. Use the generic for trusted payloads and `parse` at trust boundaries.

### Generate a named hook per event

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

`message.created` becomes `useMessageCreated(channel, handler, options)` with the same channel and payload constraints; payload types reference the map, so editing `Message` needs no regeneration, while adding or renaming an event does. Set `runtime` to `react-centrifugo` so generated files import their types from this package. Commit the output directory with its `.simulcast-codegen.json` manifest, run `check` in CI before typechecking (it exits 1 when files are stale), and use `watch` while editing. Rename a hook with `"hookNames": { "message.created": "useNewMessage" }`. Codegen needs Node `>=22.18` and TypeScript `>=5.8 <6`.

## Common Mistakes

### HIGH: Creating event hooks without a decoder

Wrong:

```ts
import { createChannelEventHooks } from "react-centrifugo";
import type { Events } from "src/realtime/events";

export const { useChannelEvent } = createChannelEventHooks<Events>();
```

Correct: pass `decode`, as in Setup. Without it the default decoder uses the provider's event name, which Centrifugo publications never have, so every publication is ignored and no handler ever runs, with no error. Source: docs/typed-events.md#write-the-decoder.

### HIGH: Decoding `data` as if it were the publication's payload

`decode: (data) => ...` written against 0.2 treats the publication `{ data, native }` as the envelope, so its fields are never found. The decoder receives the publication; destructure `data`. Source: CHANGELOG.md.

### HIGH: Switching on a type field and casting in `useChannel`

`useChannel("rooms:demo", (data) => { if ((data as Envelope).name === "message.created") ... })` repeats the map by hand, loses the channel check and casts the payload. Declare the event map and use `useChannelEvent`. Source: docs/typed-events.md.

### HIGH: Treating the generic as validation

`useChannel<Message>(...)` accepts whatever the server sends; a malformed payload reaches the handler typed as `Message`. Use `parse` for data you do not control. Source: docs/getting-started.md#type-the-payload.

### MEDIUM: Calling `createChannelEventHooks` inside a component

It builds a new hook on every render. Call it once in a module and export `useChannelEvent`. Source: docs/typed-events.md.

### MEDIUM: Generating without `runtime`, or editing generated files

Without `"runtime": "react-centrifugo"`, generated hooks import from the generator's default binding, `@priemskiyyy/simulcast-react`, instead of this package. The next `generate` overwrites an edited hook, and fails with `CodegenFailure` when a file it would write or remove lacks the generated header; change the map or `hookNames` and regenerate instead. Source: docs/codegen.md.

## Completion

- Every event a channel carries is in the map, and handlers receive typed payloads without casts.
- A publication with an unknown envelope is ignored; a known one reaches only its event's handlers.
- `simulcast-codegen check` exits 0 in CI after `generate`, when codegen is used.
