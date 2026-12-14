---
name: realtime-authentication
description: >
  Use when authenticating Centrifugo connections or private channels in a
  React app with react-centrifugo: connection tokens with options.getToken,
  subscription tokens with getSubscriptionOptions, token refresh and expiry,
  signing out or switching accounts, stopping retries with UnauthorizedError
  when the backend refuses a token, credentials that rotate during a session,
  and writing the token callbacks against your own API. Not for mounting the
  provider (centrifuge-provider) or reading channel status
  (subscribe-to-channels).
metadata:
  purpose: >
    Teach how Centrifugo credentials flow through react-centrifugo:
    callbacks captured once per session that fetch current tokens on demand,
    UnauthorizedError for a final refusal versus a plain error for a retry,
    and session.id or session.enabled for sign-in, sign-out and account
    changes instead of new props on a running client.
  type: framework
  framework: react
  library: react-centrifugo
  library_version: "0.3.0"
sources:
  - src/types/CentrifugeConfiguration.ts
  - src/utils/createCentrifugoAdapter.ts
  - src/context/CentrifugeProvider.tsx
  - priemskiyyy/react-centrifugo:docs/configuration.md
  - priemskiyyy/react-centrifugo:docs/error-handling.md
requires:
  - centrifuge-provider
---

# Authenticate react-centrifugo

Read centrifuge-provider first: this skill assumes one provider at the root. react-centrifugo passes `options` to the `Centrifuge` constructor and the result of `getSubscriptionOptions` to `newSubscription` unchanged, so token behavior is the Centrifuge SDK's. What this package adds is when those values are read: once per session.

## Setup

```ts
// src/realtime/tokens.ts
import { UnauthorizedError } from "centrifuge";

export const parseToken = (body: unknown) => {
  if (
    typeof body !== "object" ||
    body === null ||
    !("token" in body) ||
    typeof body.token !== "string"
  ) {
    throw new Error("The token endpoint returned no token");
  }

  return body.token;
};

const requestToken = async (path: string, body: Record<string, string>) => {
  const response = await fetch(path, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (response.status === 401 || response.status === 403) {
    throw new UnauthorizedError(`${path} refused with ${response.status}`);
  }

  if (!response.ok) {
    throw new Error(`${path} failed with ${response.status}`);
  }

  return parseToken(await response.json());
};

export const getConnectionToken = () =>
  requestToken("/api/realtime/connection-token", {});

export const getSubscriptionToken = (channel: string) =>
  requestToken("/api/realtime/subscription-token", { channel });
```

```tsx
// src/RealtimeRoot.tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";
import { getConnectionToken, getSubscriptionToken } from "src/realtime/tokens";

type RealtimeRootProps = {
  accountId: string | null;
  children: ReactNode;
};

export const RealtimeRoot = ({ accountId, children }: RealtimeRootProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: accountId ?? "signed-out", enabled: accountId !== null },
      transport: "wss://realtime.example.com/connection/websocket",
      options: { getToken: getConnectionToken },
      getSubscriptionOptions: (channel) =>
        channel.startsWith("orders:")
          ? { getToken: () => getSubscriptionToken(channel) }
          : {},
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

Connection credentials go in `options`, per-channel credentials in `getSubscriptionOptions`. Return `{}` for channels that need no subscription token; Centrifugo still applies the connection's identity and the server's channel permissions. The token endpoints run on your backend and must check that the signed-in user may connect, and may read the requested channel, before signing anything.

## Core Patterns

### Know when each callback runs

| Callback                          | Read by react-centrifugo                                                                  | Called by Centrifuge                                                                                              |
| --------------------------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `options.getToken`                | when the client is built: on mount and on each `session.id` change                        | when a connection token is missing or expired, including the refresh the server schedules; not on every reconnect |
| `getSubscriptionOptions(channel)` | captured with the client; runs each time a native subscription is created for the channel | never                                                                                                             |
| the `getToken` it returns         | never                                                                                     | when that subscription needs a token, including refreshes                                                         |

A native subscription is created when the first consumer of a channel mounts, again after the last consumer left and a new one arrives, and for every channel with consumers when a new session starts.

### Read current credentials at call time

The callbacks live as long as the session, so they must fetch or read the current token when called, never return a value captured from a render. The fetch in Setup does that. When your auth library keeps the access token in memory, read it through a module-level accessor:

```ts
// src/auth/session.ts
let accessToken: string | null = null;

export const setAccessToken = (token: string | null) => {
  accessToken = token;
};

export const readAccessToken = () => accessToken;
```

```ts
// src/realtime/connectionToken.ts
import { UnauthorizedError } from "centrifuge";
import { readAccessToken } from "src/auth/session";
import { parseToken } from "src/realtime/tokens";

export const getConnectionToken = async () => {
  const accessToken = readAccessToken();

  if (accessToken === null) {
    throw new UnauthorizedError("signed out");
  }

  const response = await fetch("/api/realtime/connection-token", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!response.ok) {
    throw new Error(`Token request failed with ${response.status}`);
  }

  return parseToken(await response.json());
};
```

### Refuse finally with `UnauthorizedError`, transiently with any other error

| The callback                                   | Connection                                                                         | Subscription                                                                               |
| ---------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| resolves a token                               | connects, or refreshes in place                                                    | subscribes, or refreshes in place                                                          |
| throws `UnauthorizedError` (from `centrifuge`) | disconnects with code `disconnectedCodes.unauthorized` and does not reconnect      | becomes `unsubscribed` with code `unsubscribedCodes.unauthorized` and does not resubscribe |
| throws anything else                           | emits a client `error` (`connectToken` or `refreshToken`) and retries with backoff | emits a subscription `error` (`subscribeToken` or `refreshToken`) and retries with backoff |

A refused connection stays down until the provider builds a new session: the next sign-in changes `session.id` or sets `session.enabled` back to `true`. A refused channel stays `unsubscribed`; reading that state is covered in subscribe-to-channels.

### Sign out and switch accounts through the session

Set `session.enabled` to `false` on sign-out: the client disconnects and its subscriptions are removed. A token request already in flight is not cancelled, and when a subscription token refresh fails with a plain error, Centrifuge 5.7 retries it even though the subscription is gone; the endpoint's 401 for a signed-out user, thrown as `UnauthorizedError`, ends that retry. On an account switch, change `session.id`: the old client and its credentials are released and the new client reads the configuration of that render.

### Report refusals to the user

```tsx
import { disconnectedCodes } from "centrifuge";
import { useState } from "react";
import { useClientEvent } from "react-centrifugo";

type SessionExpiredNoticeProps = {
  onSignIn: () => void;
};

export const SessionExpiredNotice = ({
  onSignIn,
}: SessionExpiredNoticeProps) => {
  const [expired, setExpired] = useState(false);

  useClientEvent("disconnected", ({ code }) => {
    setExpired(code === disconnectedCodes.unauthorized);
  });
  useClientEvent("connected", () => {
    setExpired(false);
  });

  if (!expired) {
    return null;
  }

  return (
    <button type="button" onClick={onSignIn}>
      Sign in again to receive live updates
    </button>
  );
};
```

## Common Mistakes

### CRITICAL: Signing whatever channel the client asks for

A subscription token endpoint that signs the `channel` from the request body without checking the user lets any signed-in user read any channel. Authorize the channel against the session on the server, and configure channel permissions on Centrifugo. Source: README.md#usage, docs/configuration.md#authentication.

### HIGH: A token captured from a render

Wrong:

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

type RealtimeRootProps = {
  accountId: string;
  accessToken: string;
  children: ReactNode;
};

export const RealtimeRoot = ({
  accountId,
  accessToken,
  children,
}: RealtimeRootProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: accountId },
      transport: "wss://realtime.example.com/connection/websocket",
      options: { getToken: async () => accessToken },
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

Correct: `options: { getToken: getConnectionToken }` with a callback that fetches or reads the current token (Read current credentials at call time). The provider keeps the configuration of the render that started the session, so after the access token rotates every refresh returns the old one. The same holds for `options: { token: accessToken }` and for subscription callbacks. Source: docs/configuration.md#when-configuration-is-read, src/hooks/hooks.test.tsx.

### HIGH: A static `token` without `getToken`

`options: { token }` alone works until the token expires; then the SDK emits a `configuration` error ("token expired but no getToken function set in the configuration") and disconnects as unauthorized. Supply `getToken`; pass `token` only as the initial value alongside it. Source: centrifuge `Options.token`.

### HIGH: A plain error when the user is signed out

Throwing `new Error("401")` on a refused token makes the SDK retry with backoff indefinitely against an endpoint that will keep refusing. Throw `UnauthorizedError` for a final refusal, and keep plain errors for network failures and 5xx responses. Source: centrifuge `UnauthorizedError`.

### HIGH: New credentials passed to a running session

Handing the provider a new `getToken` or `getSubscriptionOptions` changes nothing until `session.id` changes; a test in this package asserts that a running subscription keeps the first callback. Read rotating values at call time, and change `session.id` when the identity changes. Source: docs/configuration.md#when-configuration-is-read.

### MEDIUM: Disconnecting the client on sign-out

`useCentrifuge()?.disconnect()` stops the client without telling the provider: hooks still count as consumers, and nothing reconnects until `session.id` changes or `session.enabled` goes from `false` to `true`. Set `session.enabled` to `false`. Source: docs/hooks.md#usecentrifuge.

## Completion

- A reconnect after a network drop reuses the current connection token; the token endpoint is called again only to refresh it or to retry a failed request.
- With a short-lived token, the connection survives past its expiry (the SDK refreshed it) and the refresh used the current access token.
- A 401 from the token endpoint leaves `useConnectionState()` at `disconnected` with no further token requests; a 503 is retried.
- Signing out closes the socket; a token request after it gets a 401 and is not retried.
