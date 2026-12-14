---
name: subscribe-to-channels
description: >
  Use when receiving Centrifugo publications in React or React Native
  components with react-centrifugo: useChannel with handlers, enabled and
  parse, the publication's native context (offset, tags, info), sharing one
  subscription between components, cleanup on unmount or channel change,
  useChannelDemand, useChannelStatus for subscribing, subscribed, detached
  and unsubscribed states and errors, useSubscriptionEvent for native
  subscription events, and handler errors. Not for typing several event
  types on one channel (typed-events) or presence and history
  (presence-and-history).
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

Read centrifuge-provider first: these hooks need a `CentrifugeProvider` above them. `useChannel`, `useChannelDemand` and `useChannelStatus` are re-exported unchanged from `@priemskiyyy/simulcast-react`; `useSubscriptionEvent` is this package's own. Import all of them from `react-centrifugo`.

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

Render it as `<RoomFeed key={roomId} roomId={roomId} />`: a new channel moves the subscription, but local state such as `messages` still belongs to the old room until the component remounts.

## Core Patterns

### Let the hook own the subscription

- Nothing subscribes until a component calls `useChannel` and a session is active. Mounting the provider opens the connection; mounting `useChannel` opens the subscription.
- Every consumer of the same channel under one provider shares one native subscription and one native publication listener.
- The native subscription is removed when the last consumer unmounts or passes `enabled: false`. Changing the channel argument detaches the old one. Strict Mode leaves one subscription.
- On a new session the subscription moves to the new client. Transport drops are the SDK's: it reconnects and resubscribes on its own, recovering missed publications where the channel supports it.
- The handler always sees the current render's props and state without resubscribing, so inline functions are fine and need no `useCallback`. It may be async; publications are not queued behind it.

### Subscribe conditionally with `enabled`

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

### Read Centrifugo's context from the second argument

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

The second argument is `{ data, event?, native }`. `native` is Centrifugo's `PublicationContext` (`channel`, `data`, `offset`, `tags`, `info`) once the client type is registered (centrifuge-provider). Centrifugo publications carry no event name, so `event` is absent. `offset` is present when the channel keeps history; `info` only for publications sent by a client.

To validate untrusted payloads, pass `parse`; its return type replaces the generic. Payload typing and several event types per channel are covered in typed-events.

### Show channel status without subscribing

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

| `state`        | Meaning                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `detached`     | no consumer holds a subscription, or no session is active (also the server-render value)                                                   |
| `subscribing`  | the SDK is subscribing or resubscribing                                                                                                    |
| `subscribed`   | publications arrive; `recovered` says whether missed ones were replayed (presence-and-history)                                             |
| `unsubscribed` | the SDK stopped and will not resubscribe, for example after the server refused the channel or its token callback threw `UnauthorizedError` |

`useChannelStatus` is passive: it never subscribes, so on its own it stays `detached`. Pair it with `useChannel`, or with `useChannelDemand(channel)` in a component that consumes nothing. Its optional `onChange` callback runs on later changes, never for the current value.

`error` holds the last subscription `error` event as `{ error: unknown }`, wrapping Centrifugo's `SubscriptionErrorContext`, until the channel subscribes successfully or detaches. Centrifugo emits those events for failures it retries; a refusal by the server, or `UnauthorizedError` from the token callback, moves the channel to `unsubscribed` without one. The refused subscription is kept until every consumer of the channel releases it or the session changes, so remounting one of several consumers does not retry it.

### Read the reason for a refusal or other native events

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

`useSubscriptionEvent(channel, event, handler, { enabled })` forwards Centrifugo's own context for `state`, `subscribing`, `subscribed`, `unsubscribed`, `publication`, `join`, `leave` and `error`. It demands the channel itself, so it opens the subscription like `useChannel`. Events are not replayed: a listener mounted after the subscription settled sees only later transitions, so read the current state from `useChannelStatus`.

### Handle failures inside the handler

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

A throwing parser or handler, or a rejected promise, is isolated: other consumers still receive the publication, and the error is rethrown in a microtask, where a browser's global `error` event sees it. Handlers run outside rendering, so error boundaries never catch them.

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

Centrifuge allows one subscription per channel per client, so `newSubscription` throws when a hook already holds the channel, and a hook that subscribes after the effect fails the same way. The effect also resubscribes whenever `onMessage` changes identity, and it gives up the sharing and session handling the hook provides. Source: docs/hooks.md#usecentrifuge.

### HIGH: Calling the hook conditionally

`if (isOpen) useChannel(...)` breaks the rules of hooks. Pass `{ enabled: isOpen }`; a disabled consumer releases its share of the subscription. Source: docs/configuration.md#per-hook-enabling.

### HIGH: Expecting `useChannelStatus` to open the channel

A component that only reads status sees `detached` forever. Add `useChannel` or `useChannelDemand` for the same channel. Source: docs/hooks.md#usechannelstatus.

### HIGH: Reading Centrifugo fields from the publication itself

`publication.offset`, `publication.tags` and `publication.channel` were the 0.2 shape; in 0.3 they live under `publication.native`. Source: CHANGELOG.md.

### HIGH: Treating `error === null` as healthy

A refusal sets no error, so a refused channel can be `unsubscribed` with `error: null`. Branch on `state`, and read the code and reason from `useSubscriptionEvent(channel, "unsubscribed", ...)`. Source: src/hooks/useSubscriptionEvent.ts, docs/error-handling.md.

### MEDIUM: Memoizing handlers to avoid resubscribing

`useCallback` around the handler, or a ref that mirrors it, adds nothing: handlers are read through `useEffectEvent`, and a test asserts that new callbacks and parsers do not recreate the subscription. Source: docs/hooks.md, src/hooks/hooks.test.tsx.

### MEDIUM: A handler that returns a value

Handlers are typed to return `void` or a promise, so an expression body that returns something else, such as `(message) => messages.push(message)`, fails to compile with "Type 'number' is not assignable to type 'void | Promise<unknown>'". Use a block body instead of casting. Source: `PublicationHandler` in `@priemskiyyy/simulcast-react`.

### MEDIUM: Relying on an error boundary for handler failures

Handler errors surface in a microtask, outside rendering; catch and report them in the handler. Source: docs/error-handling.md#where-failures-surface.

## Completion

- No component calls `newSubscription`, `removeSubscription`, `subscribe` or `unsubscribe` on Centrifuge objects.
- Two components on the same channel produce one subscribe frame in the network panel; unmounting both sends one unsubscribe.
- A status-only component shows `subscribed` because something demands its channel.
- Changing a prop that the handler reads does not resubscribe.
