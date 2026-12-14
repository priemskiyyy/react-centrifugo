---
name: centrifuge-provider
description: >
  Use when adding Centrifugo realtime to a React or React Native app with
  react-centrifugo: setting up the provider, connecting after sign-in and
  disconnecting on sign-out, switching accounts or servers, typing Centrifugo's
  native data, rendering on the server or in Next.js, rendering realtime
  components in tests, and inspecting channels in development. Not for tokens
  (realtime-authentication) or receiving publications (subscribe-to-channels).
metadata:
  purpose: >
    Teach that CentrifugeProvider owns the only Centrifugo client and
    its lifecycle: one provider at the root, sessions keyed by session.id and
    released with session.enabled, configuration read once per session, and
    the client type registered once instead of casting native values.
  type: framework
  framework: react
  library: react-centrifugo
  library_version: "0.3.1"
sources:
  - src/context/CentrifugeProvider.tsx
  - src/types/CentrifugeConfiguration.ts
  - src/context/RealtimeClientContext.ts
  - src/hooks/internal/useRealtimeClient.ts
  - src/utils/createCentrifugoAdapter.ts
  - priemskiyyy/react-centrifugo:docs/getting-started.md
  - priemskiyyy/react-centrifugo:docs/configuration.md
  - priemskiyyy/react-centrifugo:docs/hooks.md
  - priemskiyyy/react-centrifugo:docs/server-rendering.md
  - priemskiyyy/react-centrifugo:docs/devtools.md
requires: []
---

# Set up react-centrifugo

Every other react-centrifugo skill assumes this setup. `CentrifugeProvider` builds the Centrifugo client from one `configuration` object, connects it in an effect, and releases it. Components never create, connect or disconnect a client. They call hooks, and the hooks follow whatever session the provider currently holds.

## Rules

- Mount one `CentrifugeProvider` at the app root, above the router. See Setup.
- Put everything that must rebuild the client into `session.id`. See "Rebuild the client by changing `session.id`".
- Sign out with `session.enabled: false`, never with a `key` or `client.disconnect()`. See "Sign in, switch accounts and sign out".
- Register the client type once instead of casting native values. See "Type Centrifugo's native data".
- Reach the native client only through `useCentrifuge()`, and guard it against `null`. See "Call the native client".

## Setup

```sh
pnpm add react-centrifugo centrifuge react
```

- React `>=19.2 <20` and `centrifuge` `>=5.7.2 <6` are peer dependencies.
- The package is ESM, runs on React Native, and has no React DOM dependency.

```tsx
// src/RealtimeRoot.tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

type RealtimeRootProps = {
  accountId: string | null;
  children: ReactNode;
};

export const RealtimeRoot = ({ accountId, children }: RealtimeRootProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: accountId ?? "signed-out", enabled: accountId !== null },
      transport: "wss://realtime.example.com/connection/websocket",
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

- Mount it once, above the router and every component that uses a realtime hook.
- `transport` and `options` go to the `Centrifuge` constructor unchanged, so anything that constructor accepts works.
- Tokens belong in `options` and `getSubscriptionOptions`. Read realtime-authentication when the server requires tokens.

## Core Patterns

### Sign in, switch accounts and sign out

Drive the whole client lifecycle through `session`; this table is what the provider does for each change.

| You change                       | The provider                                                                                                       |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| mount                            | builds a client from this render's configuration and connects it in an effect                                      |
| `session.id`                     | disconnects the old client, removes its subscriptions, builds a new client and reattaches every channel in use     |
| `session.enabled` to `false`     | disconnects and removes the subscriptions; hooks keep their registrations and read their inactive values           |
| `session.enabled` back to `true` | connects a fresh `Centrifuge` instance built from the configuration captured when the current `session.id` began   |
| a new `configuration` object     | nothing, because the configuration is read only when the client is built: on mount and on each `session.id` change |

- The inactive values are `disconnected` for the connection, `detached` for channels and `null` for the client.
- The configuration that is read once covers `transport`, `options` and `getSubscriptionOptions`.
- Children stay mounted through all of these, so their state survives an account switch. That is why the session is a prop and not a React `key`.

### Rebuild the client by changing `session.id`

Use this when an endpoint, an account or static options can change while the app runs.

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

type RegionalRealtimeProps = {
  accountId: string;
  endpoint: string;
  children: ReactNode;
};

export const RegionalRealtime = ({
  accountId,
  endpoint,
  children,
}: RegionalRealtimeProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: `${accountId}@${endpoint}` },
      transport: endpoint,
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

- A new endpoint, a new account or new static options only reach Centrifugo with a new client, so derive `session.id` from them.
- Credentials that change during a session are read through callbacks instead. Read realtime-authentication for those.

### Type Centrifugo's native data

Register the client type once, in a file the TypeScript program includes.

```ts
// src/realtime/register.ts
import type { CentrifugeRealtimeClient } from "react-centrifugo";

declare module "@priemskiyyy/simulcast-react" {
  interface Register {
    client: CentrifugeRealtimeClient;
  }
}
```

- The channel hooks are re-exported from `@priemskiyyy/simulcast-react`, so the augmentation targets that module.
- With it, a publication's `native` is Centrifugo's `PublicationContext` instead of `unknown`. Nothing changes at runtime.
- The module has to resolve from your source. With pnpm, add `@priemskiyyy/simulcast-react` in the range react-centrifugo uses (`>=0.4.0 <0.5`) as a direct dependency, or TypeScript reports TS2664 "Invalid module name in augmentation".
- Declaration merging needs `interface`, so a lint rule that bans interfaces needs an exception on that line.

### Call the native client

Use `useCentrifuge()` for Centrifugo's own API from an event handler.

```tsx
import { useCentrifuge } from "react-centrifugo";

type SendButtonProps = { room: string };

export const SendButton = ({ room }: SendButtonProps) => {
  const client = useCentrifuge();

  const send = () => {
    client?.publish(room, { text: "hello" }).catch(reportError);
  };

  return (
    <button type="button" disabled={client === null} onClick={send}>
      Send
    </button>
  );
};
```

- It returns `null` before the session starts, on the server, during the first hydration render and while the session is disabled.
- It changes when the provider builds, replaces or releases a client, and not on reconnects.
- Use it to publish, read history and presence, and call RPC methods. Read presence-and-history for those calls.
- Leave connecting, disconnecting, creating subscriptions and removing them to the provider and the hooks.

### Render on the server, in Next.js and in React Native

Server rendering opens no socket, and hydration starts from the same inactive values, so markup matches. Read [server rendering](references/server-rendering.md) when the app renders on the server or uses Next.js server components.

React Native and Expo use the same package. Centrifuge uses the platform `WebSocket`, so no transport option is needed.

### Render realtime components in tests

Wrap components in a disabled session.

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

type OfflineRealtimeProps = { children: ReactNode };

export const OfflineRealtime = ({ children }: OfflineRealtimeProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: "test", enabled: false },
      transport: "ws://localhost:8000/connection/websocket",
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

- A disabled session renders the inactive values and opens no socket.
- Every hook throws without a provider. This package's own hooks throw "react-centrifugo hooks must be used within a CentrifugeProvider.".
- The re-exported channel hooks throw "Simulcast hooks must be used within a RealtimeProvider.".

### Inspect channels in development

```tsx
// src/RealtimeInspector.tsx
import { SimulcastDevtools } from "@priemskiyyy/simulcast-devtools/react";

export const RealtimeInspector = () => (
  <SimulcastDevtools initialIsOpen maxEvents={200} />
);
```

- Install `@priemskiyyy/simulcast-devtools` as a dev dependency.
- Render the panel inside `CentrifugeProvider`, behind your bundler's development flag, so production bundles drop it. With Vite, write `{import.meta.env.DEV ? <RealtimeInspector /> : null}`.
- It shows the connection, every channel with its state, listener counts and last error, and an event timeline. It never subscribes to a channel or keeps one alive.
- Under Strict Mode the first milliseconds show a session start, end and start again. That is React's double effect, not a reconnect.

## Common Mistakes

### HIGH: Creating a Centrifuge client yourself

Wrong:

```tsx
import { Centrifuge } from "centrifuge";
import { useEffect } from "react";

useEffect(() => {
  const client = new Centrifuge(
    "wss://realtime.example.com/connection/websocket",
  );
  client.connect();
}, []);
```

Correct:

```tsx
import { useCentrifuge } from "react-centrifugo";

export const PingButton = () => {
  const client = useCentrifuge();

  const ping = () => {
    client?.publish("pings", {}).catch(reportError);
  };

  return (
    <button type="button" disabled={client === null} onClick={ping}>
      Ping
    </button>
  );
};
```

The extra client opens a second socket the hooks never see and shares no subscriptions with them, and this one is never disconnected. Mount `CentrifugeProvider` once and read the client with `useCentrifuge()`. Source: docs/hooks.md#usecentrifuge.

### HIGH: A provider per page, route or feature

Wrong:

```tsx no-check
<Route path="/rooms" element={<RealtimeRoot accountId={accountId}><Rooms /></RealtimeRoot>} />
<Route path="/orders" element={<RealtimeRoot accountId={accountId}><Orders /></RealtimeRoot>} />
```

Correct:

```tsx
import type { ReactNode } from "react";
import { RealtimeRoot } from "src/RealtimeRoot";

type AppProps = { accountId: string | null; router: ReactNode };

export const App = ({ accountId, router }: AppProps) => (
  <RealtimeRoot accountId={accountId}>{router}</RealtimeRoot>
);
```

Each provider builds its own client and socket, and channels are shared only among hooks under the same provider. Navigating between routes disconnects one client and connects another. Source: src/context/CentrifugeProvider.tsx.

### HIGH: An unstable `session.id`

Wrong:

```tsx no-check
configuration={{
  session: { id: crypto.randomUUID() },
  transport: "wss://realtime.example.com/connection/websocket",
}}
```

Correct:

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

type TenantRealtimeProps = {
  tenantId: string;
  accountId: string;
  children: ReactNode;
};

export const TenantRealtime = ({
  tenantId,
  accountId,
  children,
}: TenantRealtimeProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: `${tenantId}:${accountId}` },
      transport: "wss://realtime.example.com/connection/websocket",
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

A value that differs between renders builds a new client on every render, which reconnects and resubscribes everything each time. Derive it from what should rebuild the client: the account, the endpoint or a tenant. Source: src/context/CentrifugeProvider.tsx.

### HIGH: Expecting a running client to pick up new configuration

Wrong:

```tsx no-check
configuration={{
  session: { id: accountId },
  transport: endpoint,
}}
```

Correct:

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

type EndpointRealtimeProps = {
  accountId: string;
  endpoint: string;
  children: ReactNode;
};

export const EndpointRealtime = ({
  accountId,
  endpoint,
  children,
}: EndpointRealtimeProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: `${accountId}@${endpoint}` },
      transport: endpoint,
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

A new transport, `options` or `getSubscriptionOptions` changes nothing until `session.id` changes. Toggling `enabled` reconnects with the configuration captured for the current id, so put what must change into `session.id` and read rotating credentials inside callbacks. Source: docs/configuration.md#when-configuration-is-read.

### HIGH: Reconnecting with a `key` or driving the client directly

Wrong:

```tsx no-check
<CentrifugeProvider key={accountId} configuration={configuration}>

const signOut = () => {
  client?.disconnect();
};
```

Correct:

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

type AccountRealtimeProps = {
  accountId: string | null;
  children: ReactNode;
};

export const AccountRealtime = ({
  accountId,
  children,
}: AccountRealtimeProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: accountId ?? "signed-out", enabled: accountId !== null },
      transport: "wss://realtime.example.com/connection/websocket",
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

A `key` remounts the whole subtree and drops component state. `client.disconnect()` stops the client without telling the provider, so hooks still count as consumers. Nothing reconnects until `session.id` changes, or until `session.enabled` turns from false back to `true`. Source: docs/configuration.md#sessions, docs/hooks.md#usecentrifuge.

### MEDIUM: Casting `publication.native` instead of registering

`publication.native as PublicationContext` repeats a type the registration gives every hook. Add the `Register` augmentation once; if it fails with TS2664 under pnpm, add `@priemskiyyy/simulcast-react` as a direct dependency. Source: docs/hooks.md#native-types.

### MEDIUM: Using the native client before the session exists

`useCentrifuge()` is `null` on the server, in the first hydration render and while the session is disabled, and `client.publish(...)` without a guard throws there. Guard with `client === null` or optional chaining, and list `client` in the dependencies of any effect that uses it. Source: docs/server-rendering.md.

## Completion

- Search the source for `<CentrifugeProvider` and for `new Centrifuge(`. Expect one provider at the root and no client built by hand; otherwise move the provider above the router and replace each hand-built client with `useCentrifuge()`.
- Open the browser's network panel. Expect one WebSocket per tab; Strict Mode in development opens one, closes it and reopens it. More sockets mean a second provider or a hand-built client.
- Switch accounts. Expect one disconnect and one connect without the page remounting; a remount means a `key` on the provider.
- Sign out. Expect the socket to close and `useConnectionState()` to read `disconnected`; otherwise sign out with `session.enabled: false`.
- Run `tsc`. `publication.native.offset` must type-check without a cast; otherwise add the `Register` augmentation and its direct dependency.
