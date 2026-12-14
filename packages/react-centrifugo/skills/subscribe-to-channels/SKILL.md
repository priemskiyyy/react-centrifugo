---
name: subscribe-to-channels
description: >
  Use when receiving Centrifugo publications in React or React Native
  components with react-centrifugo: listening to a channel, subscribing only
  while a condition holds, reading a publication's offset, tags or author,
  sharing one subscription between components, showing whether a channel is
  live, retrying or refused, showing why the server refused a channel, and
  handling errors thrown in handlers. Not for typing several event types on
  one channel (typed-events) or presence and history (presence-and-history).
metadata:
  purpose: >
    Teach how to consume channels only through the hooks, which share one
    native subscription per channel, keep handlers current without
    resubscribing and release the subscription with the last consumer,
    instead of managing Centrifuge subscriptions in effects; and to read
    channel status, including refusals, from the passive status hook.
  type: framework
  framework: react
  library: react-centrifugo
  library_version: "0.3.0"
sources:
  - src/index.ts
  - src/hooks/useSubscriptionEvent.ts
  - src/hooks/internal/useNativeChannel.ts
  - src/hooks/hooks.test.tsx
  - priemskiyyy/react-centrifugo:docs/getting-started.md
  - priemskiyyy/react-centrifugo:docs/hooks.md
  - priemskiyyy/react-centrifugo:docs/error-handling.md
requires:
  - centrifuge-provider
---

# Subscribe to channels with react-centrifugo

Read centrifuge-provider first: these hooks need a `CentrifugeProvider` above them. `useChannel`, `useChannelDemand` and `useChannelStatus` come unchanged from the React binding. That binding is `@priemskiyyy/simulcast-react`. `useSubscriptionEvent` is this package's own. Import all of them from `react-centrifugo`.

## Rules

- Receive publications with `useChannel(channel, handler)`, and never create subscriptions on the client. See Setup.
- Subscribe conditionally with `{ enabled }`, never with a conditional hook call. See "Subscribe only while a condition holds".
- Read Centrifugo's fields from `publication.native`. See "Read Centrifugo's context from the second argument".
- Render channel status with `useChannelStatus(channel)` next to a consumer, and react to its changes with the callback form. See "Show whether a channel is live".
- Catch and report failures inside the handler. See "Handle failures inside the handler".

## Setup

```tsx
import { useState } from "react";
import { useChannel } from "react-centrifugo";

type Message = { id: string; text: string };

type RoomFeedProps = { roomId: string };

export const RoomFeed = ({ roomId }: RoomFeedProps) => {
  const [messages, setMessages] = useState<Message[]>([]);

  useChannel<Message>(`rooms:${roomId}`, (message) => {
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

Render it as `<RoomFeed key={roomId} roomId={roomId} />`. A new channel moves the subscription, but local state such as `messages` still belongs to the old room until the component remounts.

## Core Patterns

### Let the hook own the subscription

Rely on these guarantees instead of managing subscriptions yourself.

- Nothing subscribes until a component calls `useChannel` and a session is active. Mounting the provider opens the connection; mounting `useChannel` opens the subscription.
- Every consumer of the same channel under one provider shares one native subscription and one native publication listener. The subscription is removed when the last consumer unmounts or passes `enabled: false`, and Strict Mode leaves one subscription.
- Changing the channel argument detaches the old channel. On a new session the subscription moves to the new client, and transport drops are the SDK's: it reconnects and resubscribes, recovering missed publications where the channel supports it.
- The handler always sees the current render's props and state without resubscribing, so inline functions need no `useCallback`. It may be async, and publications are not queued behind it.

### Subscribe only while a condition holds

Pass `enabled` when a component should listen only sometimes.

```tsx
import { useChannel } from "react-centrifugo";

type TypingIndicatorProps = {
  roomId: string;
  isOpen: boolean;
  onTyping: (userId: string) => void;
};

export const TypingIndicator = ({
  roomId,
  isOpen,
  onTyping,
}: TypingIndicatorProps) => {
  useChannel<{ userId: string }>(
    `typing:${roomId}`,
    ({ userId }) => {
      onTyping(userId);
    },
    { enabled: isOpen },
  );

  return null;
};
```

A disabled consumer releases its share of the subscription.

### Read Centrifugo's context from the second argument

Use the second argument when you need the offset, the tags or the author.

```tsx no-check
import { useChannel } from "react-centrifugo";

type OrderUpdatesProps = {
  onUpdate: (offset: number | undefined, author: string | undefined) => void;
};

export const OrderUpdates = ({ onUpdate }: OrderUpdatesProps) => {
  useChannel("orders:updates", (_data, publication) => {
    onUpdate(publication.native.offset, publication.native.info?.user);
  });

  return null;
};
```

- The second argument is `{ data, event?, native }`. Centrifugo publications carry no event name, so `event` is absent.
- `native` is Centrifugo's `PublicationContext` once the client type is registered (centrifuge-provider). It holds these fields:
  - `channel`
  - `data`
  - `offset`
  - `tags`
  - `info`
- `offset` is present when the channel keeps history. `info` is present only for publications sent by a client.
- To validate untrusted payloads, pass `parse`; its return type replaces the generic. Read typed-events for payload typing and several event types per channel.

### Show whether a channel is live

Use `useChannelStatus` to render a channel's state, together with something that demands the channel.

```tsx
import { useChannelDemand, useChannelStatus } from "react-centrifugo";

type LiveBadgeProps = { channel: string };

export const LiveBadge = ({ channel }: LiveBadgeProps) => {
  useChannelDemand(channel);
  const { state, error } = useChannelStatus(channel);

  if (state === "subscribed") {
    return <span>Live</span>;
  }

  if (state === "unsubscribed") {
    return <span>Unavailable</span>;
  }

  return <span>{error === null ? "Connecting" : "Retrying"}</span>;
};
```

| `state`        | Meaning                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `detached`     | No consumer holds a subscription, or no session is active. It is also the server-render value.                                              |
| `subscribing`  | The SDK is subscribing or resubscribing.                                                                                                    |
| `subscribed`   | Publications arrive. `recovered` says whether missed ones were replayed (presence-and-history).                                             |
| `unsubscribed` | The SDK stopped and will not resubscribe, for example after the server refused the channel or its token callback threw `UnauthorizedError`. |

- `useChannelStatus` is passive: it never subscribes, so on its own it stays `detached`. Pair it with `useChannel`, or with `useChannelDemand(channel)` in a component that consumes nothing.
- `useChannelStatus(channel, onChange)` also calls `onChange` with each later status, never with the current one. It sees the current render's props, may be async, and a throw or rejection is rethrown in a microtask.
- `error` holds the last subscription error event as `{ error: unknown }`. It wraps Centrifugo's `SubscriptionErrorContext`, and stays until the channel subscribes successfully or detaches.
- Centrifugo emits `error` events only for failures it retries. A refusal by the server, or `UnauthorizedError` from the token callback, moves the channel to `unsubscribed` without one. The refused subscription is kept until every consumer releases it or the session changes, so remounting one of several consumers does not retry it.

### Show why the server refused a channel

Use `useSubscriptionEvent` for a native event's context, such as an unsubscribe code and reason.

```tsx
import type { UnsubscribedContext } from "centrifuge";
import { useState } from "react";
import { useSubscriptionEvent } from "react-centrifugo";

type ChannelRefusalProps = { channel: string };

export const ChannelRefusal = ({ channel }: ChannelRefusalProps) => {
  const [refusal, setRefusal] = useState<UnsubscribedContext | null>(null);

  useSubscriptionEvent(channel, "unsubscribed", setRefusal);
  useSubscriptionEvent(channel, "subscribed", () => {
    setRefusal(null);
  });

  if (refusal === null) {
    return null;
  }

  return (
    <p role="alert">
      {refusal.reason} ({refusal.code})
    </p>
  );
};
```

- It takes a channel, an event name, a handler and an optional `{ enabled }`, and forwards Centrifugo's own context.
- The events are:
  - `state`
  - `subscribing`
  - `subscribed`
  - `unsubscribed`
  - `publication`
  - `join`
  - `leave`
  - `error`
- It demands the channel itself, so it opens the subscription like `useChannel`.
- Events are not replayed. A listener mounted after the subscription settled sees only later transitions, so read the current state from `useChannelStatus`.

### Handle failures inside the handler

Catch inside the handler, because nothing outside it can.

```tsx
import { useChannel } from "react-centrifugo";

type MessageSaverProps = {
  save: (data: unknown) => Promise<void>;
  report: (error: unknown) => void;
};

export const MessageSaver = ({ save, report }: MessageSaverProps) => {
  useChannel("rooms:demo", async (message) => {
    try {
      await save(message);
    } catch (error) {
      report(error);
    }
  });

  return null;
};
```

- A throwing parser or handler, or a rejected promise, is isolated: other consumers still receive the publication.
- The error is rethrown in a microtask, where a browser's global `error` event sees it.
- Handlers run outside rendering, so error boundaries never catch them.

## Common Mistakes

### HIGH: Managing a Centrifuge subscription in an effect

Wrong:

```tsx
import { useEffect } from "react";
import { useCentrifuge } from "react-centrifugo";

type RoomFeedProps = {
  onMessage: (data: unknown) => void;
};

export const RoomFeed = ({ onMessage }: RoomFeedProps) => {
  const client = useCentrifuge();

  useEffect(() => {
    if (client === null) {
      return;
    }

    const subscription = client.newSubscription("rooms:demo");
    subscription.on("publication", ({ data }) => onMessage(data));
    subscription.subscribe();

    return () => {
      client.removeSubscription(subscription);
    };
  }, [client, onMessage]);

  return null;
};
```

Correct:

```tsx
import { useChannel } from "react-centrifugo";

type RoomFeedProps = {
  onMessage: (data: unknown) => void;
};

export const RoomFeed = ({ onMessage }: RoomFeedProps) => {
  useChannel("rooms:demo", (data) => {
    onMessage(data);
  });

  return null;
};
```

Centrifuge allows one subscription per channel per client, so `newSubscription` throws when a hook already holds the channel, and a hook that subscribes after the effect fails the same way. The effect also resubscribes whenever `onMessage` changes identity, and gives up the sharing and session handling the hook provides. Source: docs/hooks.md#usecentrifuge.

### HIGH: Watching the hook's value with `useEffect`

Wrong:

```tsx
import { useEffect } from "react";
import { useChannelStatus } from "react-centrifugo";

const { state } = useChannelStatus(channel);

useEffect(() => {
  if (state !== "unsubscribed") {
    return;
  }

  onRefused();
}, [state, onRefused]);
```

Correct:

```tsx
import { useChannelStatus } from "react-centrifugo";

type RefusalAlertProps = { channel: string; onRefused: () => void };

export const RefusalAlert = ({ channel, onRefused }: RefusalAlertProps) => {
  useChannelStatus(channel, (status) => {
    if (status.state !== "unsubscribed") {
      return;
    }

    onRefused();
  });

  return null;
};
```

The effect acts a render after the change, fires again on every mount while the channel is still refused, and runs again whenever `onRefused` changes identity. The callback runs once per status change with the current props. Source: docs/hooks.md#usechannelstatus.

### HIGH: Calling the hook conditionally

Wrong:

```tsx
import { useChannel } from "react-centrifugo";

if (isOpen) {
  useChannel(`typing:${roomId}`, onTyping);
}
```

Correct:

```tsx
import { useChannel } from "react-centrifugo";

type TypingListenerProps = {
  roomId: string;
  isOpen: boolean;
  onTyping: (data: unknown) => void;
};

export const TypingListener = ({
  roomId,
  isOpen,
  onTyping,
}: TypingListenerProps) => {
  useChannel(`typing:${roomId}`, onTyping, { enabled: isOpen });

  return null;
};
```

A conditional call breaks the rules of hooks. With `enabled: false` the consumer releases its share of the subscription instead. Source: docs/configuration.md#per-hook-enabling.

### HIGH: Expecting `useChannelStatus` to open the channel

Wrong:

```tsx
import { useChannelStatus } from "react-centrifugo";

const { state } = useChannelStatus(channel);
```

Correct:

```tsx
import { useChannelDemand, useChannelStatus } from "react-centrifugo";

type ChannelStateProps = { channel: string };

export const ChannelState = ({ channel }: ChannelStateProps) => {
  useChannelDemand(channel);
  const { state } = useChannelStatus(channel);

  return <span>{state}</span>;
};
```

A component that only reads status sees `detached` forever. Add `useChannel` or `useChannelDemand` for the same channel. Source: docs/hooks.md#usechannelstatus.

### HIGH: Reading Centrifugo fields from the publication itself

Wrong:

```tsx expect-error=TS2339
import { useChannel } from "react-centrifugo";

useChannel("orders:updates", (_data, publication) => {
  onUpdate(publication.offset);
});
```

Correct:

```tsx no-check
import { useChannel } from "react-centrifugo";

type OrderOffsetProps = { onUpdate: (offset: number | undefined) => void };

export const OrderOffset = ({ onUpdate }: OrderOffsetProps) => {
  useChannel("orders:updates", (_data, publication) => {
    onUpdate(publication.native.offset);
  });

  return null;
};
```

`publication.offset`, `publication.tags` and `publication.channel` were the 0.2 shape. In 0.3 they live under `publication.native`, and TypeScript rejects the old fields with TS2339. Source: CHANGELOG.md.

### HIGH: Treating `error === null` as healthy

Wrong:

```tsx
import { useChannelStatus } from "react-centrifugo";

const { error } = useChannelStatus(channel);
const isHealthy = error === null;
```

Correct:

```tsx
import { useChannelDemand, useChannelStatus } from "react-centrifugo";

type ChannelHealthProps = { channel: string };

export const ChannelHealth = ({ channel }: ChannelHealthProps) => {
  useChannelDemand(channel);
  const { state } = useChannelStatus(channel);

  return <span>{state === "subscribed" ? "Healthy" : "Not receiving"}</span>;
};
```

A refusal sets no error, so a refused channel can be `unsubscribed` with `error: null`. Branch on `state`, and read the code and reason from `useSubscriptionEvent(channel, "unsubscribed", ...)`. Source: src/hooks/useSubscriptionEvent.ts, docs/error-handling.md.

### MEDIUM: Memoizing handlers to avoid resubscribing

`useCallback` around the handler, or a ref that mirrors it, adds nothing. Handlers are read through `useEffectEvent`, and a test asserts that new callbacks and parsers do not recreate the subscription. Source: docs/hooks.md, src/hooks/hooks.test.tsx.

### MEDIUM: A handler that returns a value

Handlers are typed to return `void` or a promise. An expression body that returns something else, such as `(message) => messages.push(message)`, fails to compile with "Type 'number' is not assignable to type 'void | Promise<unknown>'". Use a block body instead of casting. Source: `PublicationHandler` in `@priemskiyyy/simulcast-react`.

### MEDIUM: Relying on an error boundary for handler failures

Handler errors surface in a microtask, outside rendering. Catch and report them in the handler. Source: docs/error-handling.md#where-failures-surface.

## Completion

- Search for `newSubscription` and `removeSubscription` on the client. Search for `.subscribe()` and `.unsubscribe()` on subscription objects. Expect none; replace each with `useChannel` or `useChannelDemand`.
- Mount two components on the same channel. Expect one subscribe frame in the network panel, and one unsubscribe after both unmount; more frames mean a hand-made subscription or a second provider.
- Render a status-only component. Expect `subscribed`; `detached` means nothing demands its channel.
- Change a prop that the handler reads. Expect no new subscribe frame; one means the subscription is managed in an effect.
