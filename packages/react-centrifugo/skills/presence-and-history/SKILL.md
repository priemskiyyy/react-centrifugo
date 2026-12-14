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

type RealtimeRootProps = {
  accountId: string;
  children: ReactNode;
};

export const RealtimeRoot = ({ accountId, children }: RealtimeRootProps) => (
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

Presence snapshots and history are server state, so the examples keep them in TanStack Query (`@tanstack/react-query`) and expect a `QueryClientProvider` above them.

## Core Patterns

### Read the channel status, or react to its changes

`useChannelStatus` has a read form and a react form:

```tsx
import { useQueryClient } from "@tanstack/react-query";
import { useChannelStatus } from "react-centrifugo";

type RoomStateProps = { room: string };

export const RoomState = ({ room }: RoomStateProps) => {
  const queryClient = useQueryClient();
  const { state } = useChannelStatus(room, (status) => {
    if (status.state !== "subscribed") {
      return;
    }

    return queryClient.invalidateQueries({ queryKey: ["rooms", room] });
  });

  return <span>{state}</span>;
};
```

`const status = useChannelStatus(room)` reads the status and re-renders on every change. `useChannelStatus(room, onChange)` also calls `onChange` with each later status, never with the current one, and always with the current render's props; the component still re-renders. The callback may be async, and a throw or rejection is rethrown in a microtask without stopping other listeners. React to a change in the callback, and read the return value for what to render now.

### Show who is online and keep it current

```tsx no-check
import {
  queryOptions,
  skipToken,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import {
  useCentrifuge,
  useChannelStatus,
  useSubscriptionEvent,
} from "react-centrifugo";

type OnlineUsersProps = { room: string };

export const OnlineUsers = ({ room }: OnlineUsersProps) => {
  const client = useCentrifuge();
  const queryClient = useQueryClient();
  const { state } = useChannelStatus(room);
  const presence = queryOptions({
    queryKey: ["presence", room],
    queryFn:
      client === null || state !== "subscribed"
        ? skipToken
        : async () => {
            const { clients } = await client.presence(room);

            return clients;
          },
    staleTime: Infinity,
    gcTime: 0,
  });
  const { data: clients = {} } = useQuery(presence);

  useSubscriptionEvent(room, "subscribed", () =>
    queryClient.invalidateQueries({ queryKey: presence.queryKey }),
  );
  useSubscriptionEvent(room, "join", ({ info }) => {
    queryClient.setQueryData(presence.queryKey, (current) =>
      current === undefined ? current : { ...current, [info.client]: info },
    );
  });
  useSubscriptionEvent(room, "leave", ({ info }) => {
    queryClient.setQueryData(presence.queryKey, (current) => {
      if (current === undefined) {
        return current;
      }

      const { [info.client]: _left, ...rest } = current;

      return rest;
    });
  });

  const users = new Set(Object.values(clients).map((info) => info.user));

  return <span>{users.size} online</span>;
};
```

`useSubscriptionEvent` demands the channel, so the room is subscribed while this component is mounted. The query loads the first snapshot once `useChannelStatus` reads `subscribed`, and each later `subscribed` event invalidates it, so every resubscribe after a reconnect reloads it. Join and leave events patch the cached snapshot in between. `staleTime: Infinity` leaves reloading to those events, and `gcTime: 0` drops the snapshot with the last component that keeps it current. Presence is keyed by connection (`info.client`); one user with two tabs is two entries with the same `info.user`. For counts alone, `client.presenceStats(room)` returns `{ numClients, numUsers }`.

### Load history, and again when recovery fails

```tsx no-check
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useCentrifuge, useChannel, useChannelStatus } from "react-centrifugo";

type Message = { offset: number; text: string };

type RoomHistoryProps = { room: string };

const toMessage = (offset: number | undefined, data: unknown) =>
  offset === undefined ||
  typeof data !== "object" ||
  data === null ||
  !("text" in data) ||
  typeof data.text !== "string"
    ? []
    : [{ offset, text: data.text }];

export const RoomHistory = ({ room }: RoomHistoryProps) => {
  const client = useCentrifuge();
  const queryClient = useQueryClient();
  const queryKey = ["history", room];
  const { state } = useChannelStatus(room, (status) => {
    if (status.state !== "subscribed") {
      return;
    }

    if (status.recovered) {
      return;
    }

    return queryClient.invalidateQueries({ queryKey });
  });
  const { data: loaded = [] } = useQuery({
    queryKey,
    queryFn:
      client === null || state !== "subscribed"
        ? skipToken
        : async () => {
            const { publications } = await client.history(room, {
              limit: 50,
              reverse: true,
            });

            return publications.flatMap((publication) =>
              toMessage(publication.offset, publication.data),
            );
          },
    staleTime: Infinity,
    gcTime: 0,
  });
  const [received, setReceived] = useState<Message[]>([]);

  useChannel(room, (data, publication) => {
    setReceived((current) => [
      ...current,
      ...toMessage(publication.native.offset, data),
    ]);
  });

  const messages = new Map(
    [...loaded, ...received].map((message) => [message.offset, message]),
  );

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

`recovered` is `false` on a first subscription (unless the subscription options set `since`) and after a resubscribe that could not replay what was missed, so the status callback reloads history exactly when the stream may have a gap; after a successful recovery the missed publications arrive through `useChannel` instead. The query loads the first page once the room reads `subscribed`, a reload replaces that page, and `received` keeps every publication since mount. Publications can arrive while history loads, so the list merges both by `offset`, which Centrifugo assigns per channel when history is enabled. The callback also runs when a subscription error arrives while subscribed; the reload it starts is harmless, because the merge drops duplicates. When recovery fails and history cannot cover the gap, refetch from your own API.

For the SDK's detail, `useSubscriptionEvent(room, "subscribed", ({ wasRecovering, recovered }) => ...)` tells whether the subscribe request attempted recovery at all, and whether it recovered everything.

### Publish and call RPC from event handlers

```tsx
import { useCentrifuge, useConnectionState } from "react-centrifugo";

type ComposerProps = { room: string };

export const Composer = ({ room }: ComposerProps) => {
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

`useCentrifuge()` is `null` before the session starts and on the server, and a presence snapshot taken before the channel is subscribed misses the joins and leaves that happen before its events start arriving. Guard on `client === null` and wait for `useChannelStatus(room).state === "subscribed"`, as the queries' `skipToken` does. Source: docs/hooks.md#usecentrifuge.

### HIGH: Fetching history once on mount

A mount-only load misses every gap after a reconnect whose recovery failed. Reload from the `useChannelStatus` callback whenever a subscribe ends with `recovered` set to `false`. Source: docs/error-handling.md#recovering-missed-publications.

### HIGH: Watching the hook's value with `useEffect`

Wrong:

```tsx
import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useChannelStatus } from "react-centrifugo";

type HistoryReloaderProps = { room: string };

export const HistoryReloader = ({ room }: HistoryReloaderProps) => {
  const queryClient = useQueryClient();
  const { state, recovered } = useChannelStatus(room);

  useEffect(() => {
    if (state !== "subscribed") {
      return;
    }

    if (recovered) {
      return;
    }

    queryClient.invalidateQueries({ queryKey: ["history", room] });
  }, [queryClient, room, state, recovered]);

  return null;
};
```

Correct:

```tsx
import { useQueryClient } from "@tanstack/react-query";
import { useChannelStatus } from "react-centrifugo";

type HistoryReloaderProps = { room: string };

export const HistoryReloader = ({ room }: HistoryReloaderProps) => {
  const queryClient = useQueryClient();

  useChannelStatus(room, ({ state, recovered }) => {
    if (state !== "subscribed") {
      return;
    }

    if (recovered) {
      return;
    }

    return queryClient.invalidateQueries({ queryKey: ["history", room] });
  });

  return null;
};
```

The effect acts a render after the change, runs again on every mount while `recovered` is still `false`, and runs once per mounted component; a resubscribe that ends between two renders with the same values never reaches it. The callback runs once per status change. Source: docs/error-handling.md#recovering-missed-publications, docs/hooks.md#usechannelstatus.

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
