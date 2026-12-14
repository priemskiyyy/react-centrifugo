# Configuration

The provider takes one `configuration` object:

```ts
import type { Centrifuge, SubscriptionOptions } from "centrifuge";

type CentrifugeConfiguration = {
  session: { id: string; enabled?: boolean };
  transport: ConstructorParameters<typeof Centrifuge>[0];
  options?: ConstructorParameters<typeof Centrifuge>[1];
  getSubscriptionOptions?: (channel: string) => SubscriptionOptions;
};
```

`options` and the result of `getSubscriptionOptions` use Centrifuge's own option
types and reach the SDK unchanged, callbacks included.

## Sessions

A session is one Centrifuge client and everything attached to it.

`session.id` decides **when the client is replaced**. Change it and the provider
tears down the old client and builds a new one, reattaching every channel that
still has consumers. Children stay mounted and keep their state, which is why
this is a prop rather than a React `key`.

Most applications key it on whatever invalidates the connection:

```tsx no-check
<CentrifugeProvider
  configuration={{
    session: { id: accountId, enabled: isAuthenticated },
    transport: realtimeUrl,
  }}
>
```

`session.enabled` defaults to `true`. Setting it to `false` releases the session:
the client disconnects, subscriptions are removed, and hooks fall back to their
inactive snapshots. Re-enabling builds a fresh session.

Passing a new object literal every render does **not** reconnect. Only
`session.id` and `session.enabled` do.

## When configuration is read

The configuration is read when the provider builds a client: on mount and
whenever `session.id` changes. The client keeps the `transport`, `options`, and
`getSubscriptionOptions` of that render until `session.id` changes, so passing
new ones changes nothing, and re-enabling a disabled session reconnects with the
same ones. Change `session.id` to apply them.

Within a session, `getSubscriptionOptions` runs whenever a subscription is
created for a channel: when its first consumer mounts, and again if the channel
was released and is demanded later. The `getToken` it returns runs whenever
Centrifugo asks for a subscription token, including refreshes. Keep that
callback reading from somewhere it can stay current, such as a store or a
module-level accessor.

## Authentication

Connection credentials go in `options`, per-channel credentials in
`getSubscriptionOptions`:

```tsx no-check
<CentrifugeProvider
  configuration={{
    session: { id: accountId, enabled: isAuthenticated },
    transport: realtimeUrl,
    options: { getToken: getConnectionToken },
    getSubscriptionOptions: (channel) => ({
      getToken: () => getSubscriptionToken(channel),
    }),
  }}
>
```

Return an empty object for channels that need no subscription token. Centrifugo
still applies the connection identity and the server's channel permissions.

When a session ends, its client disconnects and its subscriptions are removed.
A token request your own code has already started is not cancelled. If a
subscription token refresh then fails with a plain error, Centrifuge retries it
even though the subscription is gone, until the callback resolves or throws
`UnauthorizedError`.

## Per-hook enabling

`session.enabled` controls the whole client. Individual hooks take their own
`enabled` flag, which affects only that consumer:

```tsx
import { useChannel } from "react-centrifugo";

useChannel("rooms:demo", onMessage, { enabled: isRoomOpen });
```

When the last enabled consumer of a channel unmounts, the native subscription is
removed. Passive status observers do not hold it open. See
[Hooks](hooks.md#usechannelstatus).
