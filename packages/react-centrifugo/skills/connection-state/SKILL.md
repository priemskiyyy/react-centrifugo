---
name: connection-state
description: >
  Use when showing or reacting to the Centrifugo connection in a React or
  React Native app with react-centrifugo: an offline or reconnecting banner
  with useConnectionState, side effects on state changes, native client
  events (connected, disconnected with code and reason, connecting, error,
  state) with useClientEvent, the native client from useCentrifuge across
  reconnects and session changes, and why the app must not reconnect by
  hand. Not for tokens and refusals (realtime-authentication) or per-channel
  status (subscribe-to-channels).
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

Read centrifuge-provider first: the provider owns the client, and these hooks observe it. `useConnectionState` is re-exported from `@priemskiyyy/simulcast-react`; `useClientEvent` and `useCentrifuge` are this package's own.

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

`useConnectionState()` returns `"disconnected" | "connecting" | "connected"` and re-renders on every change. Centrifugo's `connecting` covers reconnect attempts, so the three states map one to one. It reads `disconnected` whenever no session is active: on the server, during the first hydration render, before sign-in and after sign-out.

## Core Patterns

### Read the state, or react to its changes

`useConnectionState` has a read form and a react form:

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

`const state = useConnectionState()` reads the state and re-renders on every change. `useConnectionState(onChange)` also calls `onChange` with each later state, never with the current one, and always with the current render's props; `const state = useConnectionState(onChange)` does both. The callback may be async, and a throw or rejection is rethrown in a microtask without stopping other listeners. React to a change in the callback, and read the return value when you need the state now.

### Read native client events for their context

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

`useClientEvent(event, handler)` listens on the current native client with Centrifugo's own contexts: `connecting` and `disconnected` (`code`, `reason`), `connected` (`client`, `transport`, `data`), `error` (`type`, `error`), `state` (`oldState`, `newState`), and server-side subscription events (`publication`, `join`, `leave`, `subscribed`, `subscribing`, `unsubscribed`) plus `message`. It opens nothing, follows session replacement, and keeps the handler current without re-attaching. The handler's return value is dropped, so catch a rejection inside it; a throw escapes into the Centrifuge SDK that emitted the event. Keep the context in state when you render it, as here, and format it while rendering.

Listeners attach after the provider has started the session, so they miss what the SDK emits synchronously at startup, such as the first `connecting`. Events are never replayed. Use them for codes, reasons and old/new pairs; use `useConnectionState` for the state itself.

### Act on every connection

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

`useCentrifuge()` keeps the same `Centrifuge` through connection loss and reconnects; it changes only when the provider builds, replaces or releases a client, so an effect keyed on it runs once per session. Work that belongs to each connection goes in a `connected` listener: it runs for every connection that opens while the component is mounted, reconnects included, and follows session replacement. A component that mounts on a live connection gets no call for it, which suits work that catches up after a gap.

### Leave reconnecting to the SDK

A temporary transport loss does not tear down subscriptions or lose recovery positions: Centrifuge reconnects with backoff, and the existing subscriptions resume. Nothing in react-centrifugo disposes anything on connection events. An `unauthorized` disconnect is final by design and ends only with a new session (realtime-authentication).

## Common Mistakes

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

  return state === "connected" ? null : <p>Offline</p>;
};
```

Correct:

```tsx
import { useConnectionState } from "react-centrifugo";

export const ConnectionBanner = () => {
  const state = useConnectionState();

  return state === "connected" ? null : <p>Offline</p>;
};
```

The listener attaches after the session started and events are not replayed, so the copy misses the first transition and starts from a guess. The hook subscribes to the runtime's own state. Source: docs/hooks.md#useclientevent.

### HIGH: Reconnecting by hand

Centrifuge reconnects on its own with backoff while the state is `connecting`, and reaches `disconnected` only when it stops for good, so calling `client.connect()` in a `disconnected` handler retries a refusal the server meant as final. Toggling `session.enabled` or the provider's `key` when the connection drops replaces the native client, so its channels resubscribe without recovery positions. Let Centrifuge reconnect; start a new session only when the identity or configuration changes. Source: docs/error-handling.md#reconnects.

### MEDIUM: Showing "offline" for `disconnected`

`disconnected` is also the server-render, first-hydration, signed-out and disabled value, so an "offline" banner keyed on it flashes in server-rendered markup and shows to signed-out users. Show "reconnecting" for `connecting`, or only after the state has been `connected` once. Source: docs/server-rendering.md.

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

### MEDIUM: Expecting `useCentrifuge` to change on reconnect

An effect keyed only on `client` runs once per session, not once per reconnect. Run per-connection work in `useClientEvent("connected", ...)` instead of adding `useConnectionState()` to the effect's dependencies. Source: docs/hooks.md#usecentrifuge.

## Completion

- Connection UI reads `useConnectionState()`; no component stores the connection state in `useState` or lists it in an effect's dependencies.
- Killing the network shows `connecting` and restoring it returns to `connected` with subscriptions resumed and no extra client built.
- No code calls `connect()` or `disconnect()` on the Centrifuge client.
