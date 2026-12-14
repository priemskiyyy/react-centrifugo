---
name: connection-state
description: >
  Use when showing or reacting to the Centrifugo connection in a React or
  React Native app with react-centrifugo: an offline or reconnecting banner,
  running code when the connection changes or comes back, showing why it
  disconnected, using the native client across reconnects, and handling a
  dropped connection without reconnecting by hand. Not for tokens and
  refusals (realtime-authentication) or per-channel status
  (subscribe-to-channels).
metadata:
  purpose: >
    Teach how to read the connection state from the subscribed hook
    instead of rebuilding it from events, to use native client events only
    for their context, and to leave reconnecting to the Centrifuge SDK and
    the provider's session instead of disconnecting, reconnecting or
    remounting on connection changes.
  type: framework
  framework: react
  library: react-centrifugo
  library_version: "0.3.0"
sources:
  - src/hooks/useClientEvent.ts
  - src/hooks/useCentrifuge.ts
  - src/index.ts
  - priemskiyyy/react-centrifugo:docs/hooks.md
  - priemskiyyy/react-centrifugo:docs/error-handling.md
  - priemskiyyy/react-centrifugo:docs/server-rendering.md
requires:
  - centrifuge-provider
---

# Connection state with react-centrifugo

Read centrifuge-provider first: the provider owns the client, and these hooks observe it. `useConnectionState` is re-exported from `@priemskiyyy/simulcast-react`. `useClientEvent` and `useCentrifuge` are this package's own.

## Rules

- Render the connection with `const state = useConnectionState()`. See Setup.
- React to a change with `useConnectionState(onChange)`, never with an effect on the value. See "Read the state, or react to its changes".
- Run work on each connection in `useClientEvent("connected", ...)`. See "Act on every connection".
- Take codes and reasons from `useClientEvent`, and the state itself from `useConnectionState`. See "Show why the connection dropped".
- Never call `connect()` or `disconnect()`: Centrifuge reconnects on its own. See "Leave reconnecting to the SDK".

## Setup

```tsx
import { useConnectionState } from "react-centrifugo";

export const ConnectionBanner = () => {
  const state = useConnectionState();

  if (state !== "connecting") {
    return null;
  }

  return <p role="status">Reconnecting…</p>;
};
```

- `useConnectionState()` returns one of three states and re-renders on every change. The states are `"disconnected"`, `"connecting"` and `"connected"`.
- Centrifugo's `connecting` covers reconnect attempts, so the three states map one to one.
- It reads `disconnected` whenever no session is active: on the server, during the first hydration render, before sign-in and after sign-out.

## Core Patterns

### Read the state, or react to its changes

Use the callback form whenever a component must act on a change.

```tsx
import { useConnectionState } from "react-centrifugo";
import type { ConnectionState } from "react-centrifugo";

type ConnectionStatusProps = {
  track: (state: ConnectionState) => void;
};

export const ConnectionStatus = ({ track }: ConnectionStatusProps) => {
  const state = useConnectionState((next) => {
    track(next);
  });

  return <span>{state}</span>;
};
```

- `useConnectionState()` returns the state and re-renders on every change.
- `useConnectionState(onChange)` returns the same state and also calls `onChange` with each later state.
- The callback never runs for the current value. Read the return value when you need the state now.
- It always sees the current render's props, so it needs no `useCallback`.
- It may be async. A throw or a rejection is rethrown in a microtask, and other listeners still run.

### Show why the connection dropped

Use `useClientEvent` for the context an event carries, such as a code and a reason.

```tsx
import type { DisconnectedContext } from "centrifuge";
import { useState } from "react";
import { useClientEvent } from "react-centrifugo";

export const LastDisconnect = () => {
  const [disconnect, setDisconnect] = useState<DisconnectedContext | null>(
    null,
  );

  useClientEvent("disconnected", setDisconnect);
  useClientEvent("connected", () => {
    setDisconnect(null);
  });

  if (disconnect === null) {
    return null;
  }

  return (
    <small>
      Last disconnect: {disconnect.reason} ({disconnect.code})
    </small>
  );
};
```

- Keep the event's context in state, and format it while rendering.
- The handler always sees the current render's props without re-attaching. It opens nothing and follows session replacement.
- Its return value is dropped, so catch a rejection inside the handler. A throw escapes into the Centrifuge SDK that emitted the event.
- Listeners attach after the provider has started the session, so they miss what the SDK emits synchronously at startup, such as the first `connecting`. Events are never replayed.

`useClientEvent(event, handler)` forwards Centrifugo's own context for each client event:

| Event                                       | Context                                |
| ------------------------------------------- | -------------------------------------- |
| `connecting` and `disconnected`             | `code` and `reason`                    |
| `connected`                                 | `client`, `transport` and `data`       |
| `error`                                     | `type` and `error`                     |
| `state`                                     | `oldState` and `newState`              |
| `publication`, `join`, `leave`              | the server-side subscription's context |
| `subscribed`, `subscribing`, `unsubscribed` | the server-side subscription's context |
| `message`                                   | the message's `data`                   |

### Act on every connection

Use a `connected` listener for work that must run each time the connection opens.

```tsx
import { useCentrifuge, useClientEvent } from "react-centrifugo";

type RoomResyncProps = { room: string };

export const RoomResync = ({ room }: RoomResyncProps) => {
  const client = useCentrifuge();

  useClientEvent("connected", () => {
    if (client === null) {
      return;
    }

    client.rpc("rooms.resync", { room }).catch(reportError);
  });

  return null;
};
```

- `useCentrifuge()` keeps the same `Centrifuge` through connection loss and reconnects. It changes only when the provider builds, replaces or releases a client, so an effect keyed on it runs once per session.
- The `connected` listener runs for every connection that opens while the component is mounted, reconnects included, and follows session replacement.
- A component that mounts on a live connection gets no call for it, which suits work that catches up after a gap.

### Leave reconnecting to the SDK

A temporary transport loss needs no code.

- It does not tear down subscriptions or lose recovery positions: Centrifuge reconnects with backoff, and the existing subscriptions resume.
- Nothing in react-centrifugo disposes anything on connection events.
- An `unauthorized` disconnect is final by design and ends only with a new session. Read realtime-authentication for refusals.

## Common Mistakes

### HIGH: Watching the hook's value with `useEffect`

Wrong:

```tsx
import { useEffect } from "react";
import { useConnectionState } from "react-centrifugo";
import type { ConnectionState } from "react-centrifugo";

type ConnectionLoggerProps = {
  track: (state: ConnectionState) => void;
};

export const ConnectionLogger = ({ track }: ConnectionLoggerProps) => {
  const state = useConnectionState();

  useEffect(() => {
    track(state);
  }, [state, track]);

  return null;
};
```

Correct:

```tsx
import { useConnectionState } from "react-centrifugo";
import type { ConnectionState } from "react-centrifugo";

type ConnectionLoggerProps = {
  track: (state: ConnectionState) => void;
};

export const ConnectionLogger = ({ track }: ConnectionLoggerProps) => {
  useConnectionState((state) => {
    track(state);
  });

  return null;
};
```

The effect reports the mount as a change, acts a render after each real one, runs again whenever `track` changes identity, and runs once per mounted component. The callback runs once per change and always calls the current `track`. Source: docs/hooks.md#useconnectionstate.

### HIGH: Rebuilding the state from events

Wrong:

```tsx
import { useState } from "react";
import { useClientEvent } from "react-centrifugo";

export const ConnectionBanner = () => {
  const [state, setState] = useState("disconnected");

  useClientEvent("state", ({ newState }) => {
    setState(newState);
  });

  if (state !== "connecting") {
    return null;
  }

  return <p role="status">Reconnecting…</p>;
};
```

Correct:

```tsx
import { useConnectionState } from "react-centrifugo";

export const ConnectionBanner = () => {
  const state = useConnectionState();

  if (state !== "connecting") {
    return null;
  }

  return <p role="status">Reconnecting…</p>;
};
```

The listener attaches after the session started and events are not replayed, so the copy misses the first transition and starts from a guess. The hook subscribes to the runtime's own state. Source: docs/hooks.md#useclientevent.

### HIGH: Reconnecting by hand

Wrong:

```tsx
import { useClientEvent } from "react-centrifugo";

useClientEvent("disconnected", () => {
  client?.connect();
});
```

Correct:

```tsx
import { useConnectionState } from "react-centrifugo";

export const ReconnectingNotice = () => {
  const state = useConnectionState();

  if (state !== "connecting") {
    return null;
  }

  return <p role="status">Reconnecting…</p>;
};
```

Centrifuge reconnects on its own with backoff while the state is `connecting`, and reaches `disconnected` only when it stops for good, so `connect()` retries a refusal the server meant as final. Toggling `session.enabled` or the provider's `key` on a drop replaces the native client, and its channels resubscribe without recovery positions; start a new session only when the identity or configuration changes. Source: docs/error-handling.md#reconnects.

### MEDIUM: Showing "offline" for `disconnected`

`disconnected` is also the server-render, first-hydration, signed-out and disabled value, so an "offline" banner keyed on it flashes in server-rendered markup and shows to signed-out users. Show "reconnecting" for `connecting`, or only after the state has been `connected` once. Source: docs/server-rendering.md.

### MEDIUM: Expecting `useCentrifuge` to change on reconnect

An effect keyed only on `client` runs once per session, not once per reconnect. Run per-connection work in `useClientEvent("connected", ...)` instead of adding `useConnectionState()` to the effect's dependencies. Source: docs/hooks.md#usecentrifuge.

## Completion

- Search for `useEffect` next to `useConnectionState` and for `useState` holding a connection state. Expect neither; move the reaction into the callback form and read the state from the hook.
- Turn the network off. Expect `connecting` within seconds; `disconnected` instead means the SDK gave up, so check for an `unauthorized` refusal.
- Turn it back on. Expect `connected` with the subscriptions resumed and no extra client in the network panel; a second WebSocket means something rebuilt the client.
- Search for `.connect()` and `.disconnect()` on the Centrifuge client. Expect none; replace them with session changes on the provider.
