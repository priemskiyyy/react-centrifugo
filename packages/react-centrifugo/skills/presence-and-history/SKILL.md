---
name: presence-and-history
description: >
  Use when calling Centrifugo's own API from React with react-centrifugo:
  showing who is online and keeping that list current, counting online users,
  loading channel history and reloading it after a reconnect that missed
  messages, avoiding duplicate messages, publishing from the client, calling
  RPC methods, and requesting the channel options those features need. Not
  for receiving publications (subscribe-to-channels) or connection tokens
  (realtime-authentication).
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

Read centrifuge-provider and subscribe-to-channels first. The runtime normalizes publications and status. Everything else is Centrifugo's own API on the native client from `useCentrifuge()`, with its own types. The hooks keep owning the connection and the subscriptions: call methods on the client, and never create or remove subscriptions on it.

## Rules

- Keep presence snapshots and history in TanStack Query, and load them only once the room reads `subscribed`. See "Show who is online and keep it current".
- Reload from the `useChannelStatus` callback or a `subscribed` listener, never from an effect on the status. See "Read the channel status, or react to its changes".
- Keep presence current with `join` and `leave` events, requested with `joinLeave: true`, never with a timer. See Setup.
- Reload history when a subscribe ends with `recovered` set to `false`, and merge it with live publications by offset. See "Load history, and again when recovery fails".
- Call `publish` and `rpc` from event handlers with a `.catch`. Read [publish and RPC](references/publish-and-rpc.md) when the component sends messages or calls the server.

## Setup

Request the features the server must enable per channel through subscription options. They are captured once per session; realtime-authentication explains when they are read.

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

- `joinLeave` asks for `join` and `leave` events. `recoverable` and `positioned` ask for recovery and positioning.
- The server has to allow each request. History, presence and offsets exist only on channels where the server enables them.
- Presence snapshots and history are server state, so the examples keep them in TanStack Query (`@tanstack/react-query`). They expect a `QueryClientProvider` above them.

## Core Patterns

### Read the channel status, or react to its changes

Use the callback form whenever a component must act on a status change.

```tsx
import { useQueryClient } from "@tanstack/react-query";
import { useChannelDemand, useChannelStatus } from "react-centrifugo";

type RoomStateProps = { room: string };

export const RoomState = ({ room }: RoomStateProps) => {
  const queryClient = useQueryClient();
  useChannelDemand(room);
  const { state } = useChannelStatus(room, (status) => {
    if (status.state !== "subscribed") {
      return;
    }

    return queryClient.invalidateQueries({ queryKey: ["rooms", room] });
  });

  return <span>{state}</span>;
};
```

- `useChannelStatus(room)` returns the status and re-renders on every change.
- `useChannelStatus(room, onChange)` returns the same status and also calls `onChange` with each later status.
- `useChannelStatus` never subscribes, so pair it with `useChannelDemand(room)` or a hook that consumes the room.
- The callback never runs for the current status. Read the return value for what to render now.
- It always sees the current render's props, so it needs no `useCallback`.
- It may be async. A throw or a rejection is rethrown in a microtask, and other listeners still run.
- `useSubscriptionEvent(room, "subscribed", handler)` is the event form: it runs once per successful subscribe, with Centrifugo's own context.

### Show who is online and keep it current

Load one presence snapshot per subscription and patch it with join and leave events.

<!-- snippet: check -->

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

- `useSubscriptionEvent` demands the channel, so the room is subscribed while this component is mounted. The query loads the first snapshot once `useChannelStatus` reads `subscribed`.
- Each later `subscribed` event invalidates the snapshot, so every resubscribe after a reconnect reloads it. Join and leave events patch the cached snapshot in between.
- `staleTime: Infinity` leaves reloading to those events. `gcTime: 0` drops the snapshot with the last component that keeps it current.
- Presence is keyed by connection (`info.client`): one user with two tabs is two entries with the same `info.user`. For counts alone, `client.presenceStats(room)` returns `{ numClients, numUsers }`.

### Load history, and again when recovery fails

Load a page of history once the room is subscribed, and reload it whenever the stream may have a gap.

<!-- snippet: check -->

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

- `recovered` is `false` on a first subscription, unless the subscription options set `since`, and after a resubscribe that could not replay what was missed. After a successful recovery the missed publications arrive through `useChannel` instead.
- The query loads the first page once the room reads `subscribed`, and a reload replaces that page. `received` keeps every publication since mount, and the list merges both by `offset`, which Centrifugo assigns per channel when history is enabled.
- The callback also runs when a subscription error arrives while subscribed. The reload it starts is harmless, because the merge drops duplicates.
- When recovery fails and history cannot cover the gap, refetch from your own API. For the SDK's detail, `useSubscriptionEvent(room, "subscribed", ...)` passes `wasRecovering` and `recovered`: whether the subscribe request attempted recovery at all, and whether it recovered everything.

## Common Mistakes

### HIGH: Watching the hook's value with `useEffect`

Wrong:

```tsx
import { useEffect } from "react";
import { useChannelStatus } from "react-centrifugo";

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

### HIGH: Polling presence on a timer

Wrong:

```tsx
import { useEffect } from "react";

useEffect(() => {
  const timer = setInterval(() => {
    client?.presence(room).then(showPresence, reportError);
  }, 5000);

  return () => clearInterval(timer);
}, [client, room]);
```

Correct:

```tsx
import { useSubscriptionEvent } from "react-centrifugo";

type JoinLeaveProps = {
  room: string;
  onJoin: (client: string) => void;
  onLeave: (client: string) => void;
};

export const JoinLeave = ({ room, onJoin, onLeave }: JoinLeaveProps) => {
  useSubscriptionEvent(room, "join", ({ info }) => {
    onJoin(info.client);
  });
  useSubscriptionEvent(room, "leave", ({ info }) => {
    onLeave(info.client);
  });

  return null;
};
```

A timer costs a request per client per tick and still shows stale data between ticks. Load the snapshot once per subscription and apply `join` and `leave` events, with `joinLeave: true` requested, as "Show who is online and keep it current" does in full. Source: centrifuge `SubscriptionOptions.joinLeave`, docs/hooks.md#usesubscriptionevent.

### HIGH: Calling the API before the client or the subscription exists

Wrong:

```tsx no-check
queryFn: () => client.presence(room),
```

Correct:

```ts
import { queryOptions, skipToken } from "@tanstack/react-query";
import type { Centrifuge } from "centrifuge";
import type { ChannelStatus } from "react-centrifugo";

export const presenceStatsQuery = (
  client: Centrifuge | null,
  status: ChannelStatus,
  room: string,
) =>
  queryOptions({
    queryKey: ["presence-stats", room],
    queryFn:
      client === null || status.state !== "subscribed"
        ? skipToken
        : () => client.presenceStats(room),
  });
```

`useCentrifuge()` is `null` before the session starts and on the server. A presence snapshot taken before the channel is subscribed misses the joins and leaves that happen before its events start arriving. Guard on `client === null` and on the room's status, and pass `skipToken` until both hold. Source: docs/hooks.md#usecentrifuge.

### HIGH: Fetching history once on mount

Wrong:

```tsx
import { useQuery } from "@tanstack/react-query";

const { data } = useQuery({
  queryKey: ["history", room],
  queryFn: () => client.history(room, { limit: 50, reverse: true }),
  staleTime: Infinity,
});
```

Correct:

```tsx
import { useQueryClient } from "@tanstack/react-query";
import { useSubscriptionEvent } from "react-centrifugo";

type GapReloadProps = { room: string };

export const GapReload = ({ room }: GapReloadProps) => {
  const queryClient = useQueryClient();

  useSubscriptionEvent(room, "subscribed", ({ recovered }) => {
    if (recovered) {
      return;
    }

    return queryClient.invalidateQueries({ queryKey: ["history", room] });
  });

  return null;
};
```

A mount-only load misses every gap after a reconnect whose recovery failed. Reload whenever a subscribe ends with `recovered` set to `false`. Use a `subscribed` listener or the `useChannelStatus` callback. Source: docs/error-handling.md#recovering-missed-publications.

### HIGH: Treating `recovered === false` as proof of loss, or `true` as a full history

Wrong:

```tsx
import { useChannelStatus } from "react-centrifugo";

useChannelStatus(room, ({ state, recovered }) => {
  if (state === "subscribed" && !recovered) {
    reportError(new Error(`Messages lost in ${room}`));
  }
});
```

Correct:

```ts
import type { ChannelStatus } from "react-centrifugo";

export const needsHistoryReload = ({ state, recovered }: ChannelStatus) =>
  state === "subscribed" && !recovered;
```

`false` also means "first subscription", so it is a cue to load, not an error to report. `true` means the gap since the last subscription was replayed, not that earlier messages are on screen. Source: docs/hooks.md#usechannelstatus.

### HIGH: Creating a subscription to call `presence()` or `history()` on it

Wrong:

```tsx
const subscription = client.newSubscription(room);
const result = await subscription.presence();
```

Correct:

```ts
import type { Centrifuge } from "centrifuge";

export const countConnections = async (client: Centrifuge, room: string) => {
  const { clients } = await client.presence(room);

  return Object.keys(clients).length;
};
```

`client.newSubscription(room)` throws while a hook holds the room. Call `client.presence(room)` and `client.history(room, options)` on the client. Source: docs/hooks.md#usecentrifuge.

### MEDIUM: Expecting join and leave events without `joinLeave`

Without `joinLeave: true` in the channel's subscription options and the server's permission, `join` and `leave` never fire, and the list only changes on resubscribe. Source: centrifuge `SubscriptionEvents.join`.

### MEDIUM: Deduplicating by payload instead of offset

Two identical messages are still two messages. Use `publication.native.offset`; without history on the channel there is no offset, and no history to merge either. Source: centrifuge `PublicationContext.offset`.

## Completion

- Connect and disconnect a second client in the room. Expect the online list to change without a timer; no change means `joinLeave` is missing from the subscription options or the server's permission.
- Drop the network long enough that recovery fails, then restore it. Expect one history request; none means the reload is missing, and several mean an effect reloads per render or per component.
- Drop the network briefly on a recoverable channel. Expect no history request; one means the reload ignores `recovered`.
- Reload history while publications arrive. Expect no message twice; duplicates mean the list is not merged by offset.
- Search for `newSubscription` and `removeSubscription`. Expect none; call the method on the client instead.
