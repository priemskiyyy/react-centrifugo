---
name: presence-and-history
description: >
  Use when calling Centrifugo's own API from React with react-centrifugo:
  showing who is online with presence, presenceStats and join/leave events,
  loading channel history and refetching after a reconnect whose recovery
  failed (recovered, wasRecovering), deduplicating by offset, publishing
  from the client, calling RPC methods, and per-channel subscription options
  such as joinLeave and recoverable. Not for receiving publications
  (subscribe-to-channels) or connection tokens (realtime-authentication).
metadata:
  purpose: >
    Teach how to call presence, history, publish and RPC on the native
    client from useCentrifuge at the right moment (after the channel is
    subscribed, again when recovery fails), to keep presence live with
    join/leave events instead of polling, and to request the subscription
    options those features need through getSubscriptionOptions.
  type: framework
  framework: react
  library: react-centrifugo
  library_version: "0.3.0"
sources:
  - src/hooks/useCentrifuge.ts
  - src/hooks/useSubscriptionEvent.ts
  - src/types/CentrifugeConfiguration.ts
  - priemskiyyy/react-centrifugo:docs/hooks.md
  - priemskiyyy/react-centrifugo:docs/error-handling.md
  - priemskiyyy/react-centrifugo:docs/index.md
requires:
  - centrifuge-provider
  - subscribe-to-channels
---

# Presence, history, publish and RPC with react-centrifugo

Read centrifuge-provider and subscribe-to-channels first. The runtime normalizes publications and status; everything else is Centrifugo's own API on the native client from `useCentrifuge()`, with its own types. The hooks keep owning the connection and the subscriptions: call methods on the client, never create or remove subscriptions on it.

## Setup

Features the server must enable per channel are requested through subscription options, captured once per session (realtime-authentication explains when they are read):

```tsx
// src/RealtimeRoot.tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

export const RealtimeRoot = ({
  accountId,
  children,
}: {
  accountId: string;
  children: ReactNode;
}) => (
  <CentrifugeProvider
    configuration={{
      session: { id: accountId },
      transport: "wss://realtime.example.com/connection/websocket",
      getSubscriptionOptions: (channel) =>
        channel.startsWith("rooms:") ? { joinLeave: true } : {},
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

`joinLeave` asks for `join` and `leave` events; `recoverable` and `positioned` ask for recovery and positioning. The server has to allow each request, and history, presence and offsets exist only on channels where the server enables them.

## Core Patterns

### Show who is online and keep it current

```tsx
import { useEffect, useState } from "react";
import type { ClientInfo } from "centrifuge";
import {
  useCentrifuge,
  useChannelStatus,
  useSubscriptionEvent,
} from "react-centrifugo";

export const OnlineUsers = ({ room }: { room: string }) => {
  const client = useCentrifuge();
  const { state } = useChannelStatus(room);
  const [clients, setClients] = useState<Record<string, ClientInfo>>({});

  useSubscriptionEvent(room, "join", ({ info }) => {
    setClients((current) => ({ ...current, [info.client]: info }));
  });
  useSubscriptionEvent(room, "leave", ({ info }) => {
    setClients(({ [info.client]: _left, ...rest }) => rest);
  });

  useEffect(() => {
    if (client === null || state !== "subscribed") {
      return;
    }

    let current = true;

    client
      .presence(room)
      .then((result) => {
        if (current) {
          setClients(result.clients);
        }
      })
      .catch(reportError);

    return () => {
      current = false;
    };
  }, [client, room, state]);

  const users = new Set(Object.values(clients).map((info) => info.user));

  return <span>{users.size} online</span>;
};
```

`useSubscriptionEvent` demands the channel, so the room is subscribed while this component is mounted, and `useChannelStatus` reports when it is. The snapshot loads on every transition to `subscribed`, which includes resubscribes after a reconnect, and join/leave events keep it current in between. Presence is keyed by connection (`info.client`); one user with two tabs is two entries with the same `info.user`. For counts alone, `client.presenceStats(room)` returns `{ numClients, numUsers }`.

### Load history, and again when recovery fails

```tsx no-check
import { useEffect, useState } from "react";
import { useCentrifuge, useChannel, useChannelStatus } from "react-centrifugo";

type Message = { offset: number; text: string };

const toMessage = (offset: number | undefined, data: unknown) =>
  offset === undefined ||
  typeof data !== "object" ||
  data === null ||
  !("text" in data) ||
  typeof data.text !== "string"
    ? []
    : [{ offset, text: data.text }];

const merge = (current: Map<number, Message>, messages: Message[]) =>
  new Map([
    ...current,
    ...messages.map((message) => [message.offset, message] as const),
  ]);

export const RoomHistory = ({ room }: { room: string }) => {
  const client = useCentrifuge();
  const { state, recovered } = useChannelStatus(room);
  const [messages, setMessages] = useState(() => new Map<number, Message>());

  useChannel(room, (data, publication) => {
    setMessages((current) =>
      merge(current, toMessage(publication.native.offset, data)),
    );
  });

  useEffect(() => {
    if (client === null || state !== "subscribed" || recovered) {
      return;
    }

    let current = true;

    client
      .history(room, { limit: 50, reverse: true })
      .then(({ publications }) => {
        if (!current) {
          return;
        }

        const loaded = publications.flatMap((publication) =>
          toMessage(publication.offset, publication.data),
        );
        setMessages((existing) => merge(existing, loaded));
      })
      .catch(reportError);

    return () => {
      current = false;
    };
  }, [client, room, state, recovered]);

  return (
    <ol>
      {[...messages.values()]
        .sort((first, second) => first.offset - second.offset)
        .map((message) => (
          <li key={message.offset}>{message.text}</li>
        ))}
    </ol>
  );
};
```

`recovered` is `false` on a first subscription (unless the subscription options set `since`) and after a resubscribe that could not replay what was missed, so the effect loads history exactly when the stream may have a gap; after a successful recovery the missed publications arrive through `useChannel` instead. Publications can arrive while history loads, so merge by `offset`, which Centrifugo assigns per channel when history is enabled. When recovery fails and history cannot cover the gap, refetch from your own API.

For the SDK's detail, `useSubscriptionEvent(room, "subscribed", ({ wasRecovering, recovered }) => ...)` tells whether the subscribe request attempted recovery at all, and whether it recovered everything.

### Publish and call RPC from event handlers

```tsx
import { useCentrifuge, useConnectionState } from "react-centrifugo";

export const Composer = ({ room }: { room: string }) => {
  const client = useCentrifuge();
  const state = useConnectionState();

  const send = async (text: string) => {
    if (client === null) {
      return;
    }

    await client.publish(room, { text });
  };

  const markRead = async () => {
    if (client === null) {
      return;
    }

    const { data } = await client.rpc("rooms.markRead", { room });

    return data;
  };

  return (
    <div>
      <button
        type="button"
        disabled={state !== "connected"}
        onClick={() => {
          send("hello").catch(reportError);
        }}
      >
        Send
      </button>
      <button
        type="button"
        onClick={() => {
          markRead().catch(reportError);
        }}
      >
        Mark read
      </button>
    </div>
  );
};
```

`publish` sends through Centrifugo, and the server decides whether clients may publish to that channel. `rpc` reaches the server's RPC handler and resolves with its `data`. All of these methods return promises that reject on server errors and timeouts.

## Common Mistakes

### HIGH: Polling presence on a timer

`setInterval(() => client.presence(room), 5000)` costs a request per client per tick and still shows stale data between ticks. Load the snapshot once per subscription and apply `join`/`leave` events (with `joinLeave: true` requested). Source: centrifuge `SubscriptionOptions.joinLeave`, docs/hooks.md#usesubscriptionevent.

### HIGH: Calling the API before the client or the subscription exists

`useCentrifuge()` is `null` before the session starts and on the server, and a presence snapshot taken before the channel is subscribed misses the joins and leaves that happen before its events start arriving. Guard on `client === null` and wait for `useChannelStatus(room).state === "subscribed"`. Source: docs/hooks.md#usecentrifuge.

### HIGH: Fetching history once on mount

A mount-only effect misses every gap after a reconnect whose recovery failed. Key the load on `state` and `recovered` from `useChannelStatus`. Source: docs/error-handling.md#recovering-missed-publications.

### HIGH: Treating `recovered === false` as proof of loss, or `true` as a full history

`false` also means "first subscription", so it is a cue to load, not an error to report; `true` means the gap since the last subscription was replayed, not that earlier messages are on screen. Source: docs/hooks.md#usechannelstatus.

### HIGH: Creating a subscription to call `presence()` or `history()` on it

`client.newSubscription(room)` throws while a hook holds the room. Call `client.presence(room)` and `client.history(room, options)` on the client. Source: docs/hooks.md#usecentrifuge.

### MEDIUM: Expecting join/leave events without `joinLeave`

Without `joinLeave: true` in the channel's subscription options and the server's permission, `join` and `leave` never fire and the list only changes on resubscribe. Source: centrifuge `SubscriptionEvents.join`.

### MEDIUM: Deduplicating by payload instead of offset

Two identical messages are still two messages. Use `publication.native.offset`; without history on the channel there is no offset, and no history to merge either. Source: centrifuge `PublicationContext.offset`.

## Completion

- The online list updates on another client's connect and disconnect without a timer.
- A reconnect whose recovery fails reloads history once; a reconnect that recovers reloads nothing.
- No message appears twice after a reload.
- No component calls `newSubscription` or `removeSubscription`.
