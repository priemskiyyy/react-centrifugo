---
name: realtime-authentication
description: >
  Use when authenticating Centrifugo connections or private channels in a
  React app with react-centrifugo: fetching connection and channel tokens from
  your backend, refreshing tokens before they expire, stopping retries when the
  backend refuses a token, rotating credentials during a session, telling the
  user their session expired, and signing out or switching accounts. Not for
  mounting the provider (centrifuge-provider) or reading channel status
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

Read centrifuge-provider first: this skill assumes one provider at the root. react-centrifugo passes `options` to the `Centrifuge` constructor unchanged. It passes the result of `getSubscriptionOptions` to `newSubscription` unchanged too, so token behavior is the Centrifuge SDK's. What this package adds is when those values are read: once per session.

## Rules

- Pass token callbacks that fetch or read the current token when called, never a token captured from a render. See "Read current credentials at call time".
- Throw `UnauthorizedError` when the backend refuses for good, and a plain error when a retry can succeed. See "Refuse finally or transiently".
- Sign out with `session.enabled: false` and switch accounts by changing `session.id`. See "Sign out and switch accounts through the session".
- Authorize every requested channel on your server before signing its token. See the CRITICAL mistake.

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

- Connection credentials go in `options`. Per-channel credentials go in `getSubscriptionOptions`.
- Return `{}` for channels that need no subscription token. Centrifugo still applies the connection's identity and the server's channel permissions.
- The token endpoints run on your backend. They must check that the signed-in user may connect, and may read the requested channel, before signing anything.

## Core Patterns

### Know when each callback runs

Look up who calls a callback and when before deciding what it may capture.

| Callback                          | Read by react-centrifugo                                                                     | Called by Centrifuge                                                                                                  |
| --------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `options.getToken`                | when the client is built: on mount and on each `session.id` change                           | when a connection token is missing or expired, including the refresh the server schedules, and not on every reconnect |
| `getSubscriptionOptions(channel)` | captured with the client, and run each time a native subscription is created for the channel | never                                                                                                                 |
| the `getToken` it returns         | never                                                                                        | when that subscription needs a token, including refreshes                                                             |

A native subscription is created in three cases:

- when the first consumer of a channel mounts;
- again when a new consumer arrives after the last one left;
- for every channel with consumers when a new session starts.

### Read current credentials at call time

Use this when your auth library keeps the access token in memory and rotates it.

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

- The callbacks live as long as the session, so they must fetch or read the current token when called.
- The fetch in Setup already does that. A module-level accessor like `readAccessToken` does it for a token held in memory.

### Refuse finally or transiently

Pick the error by whether retrying can ever succeed; this table is what each outcome does.

| The callback                                   | Connection                                                                                | Subscription                                                                                      |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| resolves a token                               | connects, or refreshes in place                                                           | subscribes, or refreshes in place                                                                 |
| throws `UnauthorizedError` (from `centrifuge`) | disconnects with code `disconnectedCodes.unauthorized` and does not reconnect             | becomes `unsubscribed` with code `unsubscribedCodes.unauthorized` and does not resubscribe        |
| throws anything else                           | emits a client `error` of type `connectToken` or `refreshToken`, and retries with backoff | emits a subscription `error` of type `subscribeToken` or `refreshToken`, and retries with backoff |

- A refused connection stays down until the provider builds a new session: the next sign-in changes `session.id` or sets `session.enabled` back to `true`.
- A refused channel stays `unsubscribed`. Read subscribe-to-channels to show that state.

### Sign out and switch accounts through the session

Use `session` for every identity change.

- On sign-out, set `session.enabled` to `false`. The client disconnects and its subscriptions are removed.
- A token request already in flight is not cancelled. When a subscription token refresh fails with a plain error, Centrifuge 5.7 retries it even though the subscription is gone.
- The endpoint's 401 for a signed-out user, thrown as `UnauthorizedError`, ends that retry.
- On an account switch, change `session.id`. The old client and its credentials are released, and the new client reads the configuration of that render.

### Tell the user their session expired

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

The notice appears after an unauthorized disconnect and disappears with the next successful connection.

## Common Mistakes

### CRITICAL: Signing whatever channel the client asks for

Wrong:

```ts
// src/server/subscriptionToken.ts
import { readUserId, signSubscriptionToken } from "src/server/auth";

export const handleSubscriptionToken = async (request: Request) => {
  const userId = await readUserId(request);
  const body: unknown = await request.json();

  if (userId === null) {
    return new Response(null, { status: 401 });
  }

  if (
    typeof body !== "object" ||
    body === null ||
    !("channel" in body) ||
    typeof body.channel !== "string"
  ) {
    return new Response(null, { status: 400 });
  }

  return Response.json({
    token: await signSubscriptionToken(userId, body.channel),
  });
};
```

Correct:

```ts
// src/server/subscriptionToken.ts
import {
  canReadChannel,
  readUserId,
  signSubscriptionToken,
} from "src/server/auth";

export const handleSubscriptionToken = async (request: Request) => {
  const userId = await readUserId(request);
  const body: unknown = await request.json();

  if (userId === null) {
    return new Response(null, { status: 401 });
  }

  if (
    typeof body !== "object" ||
    body === null ||
    !("channel" in body) ||
    typeof body.channel !== "string"
  ) {
    return new Response(null, { status: 400 });
  }

  const isAllowed = await canReadChannel(userId, body.channel);

  if (!isAllowed) {
    return new Response(null, { status: 403 });
  }

  return Response.json({
    token: await signSubscriptionToken(userId, body.channel),
  });
};
```

An endpoint that signs the requested channel without checking the user lets any signed-in user read any channel. Authorize the channel against the session on the server, and configure channel permissions on Centrifugo; the 403 reaches the client as `UnauthorizedError` through Setup's `requestToken`. Source: README.md#usage, docs/configuration.md#authentication.

### HIGH: A token captured from a render

Wrong:

```tsx no-check
options: { getToken: async () => accessToken },
```

Correct:

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";
import { getConnectionToken } from "src/realtime/connectionToken";

type CurrentTokenRootProps = {
  accountId: string;
  children: ReactNode;
};

export const CurrentTokenRoot = ({
  accountId,
  children,
}: CurrentTokenRootProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: accountId },
      transport: "wss://realtime.example.com/connection/websocket",
      options: { getToken: getConnectionToken },
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

The provider keeps the configuration of the render that started the session, so after the access token rotates every refresh returns the old one. The same holds for `options: { token: accessToken }` and for subscription callbacks. Source: docs/configuration.md#when-configuration-is-read, src/hooks/hooks.test.tsx.

### HIGH: A static `token` without `getToken`

Wrong:

```tsx no-check
options: { token: initialToken },
```

Correct:

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";
import { getConnectionToken } from "src/realtime/tokens";

type PrefetchedTokenRootProps = {
  accountId: string;
  initialToken: string;
  children: ReactNode;
};

export const PrefetchedTokenRoot = ({
  accountId,
  initialToken,
  children,
}: PrefetchedTokenRootProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: accountId },
      transport: "wss://realtime.example.com/connection/websocket",
      options: { token: initialToken, getToken: getConnectionToken },
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

A token alone works until it expires. Then the SDK emits a `configuration` error ("token expired but no getToken function set in the configuration") and disconnects as unauthorized, so pass `token` only as the initial value beside `getToken`. Source: centrifuge `Options.token`.

### HIGH: A plain error when the user is signed out

Wrong:

```ts no-check
if (response.status === 401) {
  throw new Error("401");
}
```

Correct:

```ts
import { UnauthorizedError } from "centrifuge";

export const assertTokenAllowed = (response: Response) => {
  if (response.status === 401 || response.status === 403) {
    throw new UnauthorizedError(`Token refused with ${response.status}`);
  }

  if (!response.ok) {
    throw new Error(`Token request failed with ${response.status}`);
  }
};
```

A plain error makes the SDK retry with backoff indefinitely against an endpoint that will keep refusing. Throw `UnauthorizedError` for a final refusal, and keep plain errors for network failures and 5xx responses. Source: centrifuge `UnauthorizedError`.

### HIGH: New credentials passed to a running session

Wrong:

```tsx no-check
configuration={{
  session: { id: accountId },
  transport: "wss://realtime.example.com/connection/websocket",
  options: { getToken: () => exchangeToken(accessToken) },
}}
```

Correct:

```tsx
import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";
import { getConnectionToken } from "src/realtime/connectionToken";

type UserRealtimeProps = {
  userId: string;
  children: ReactNode;
};

export const UserRealtime = ({ userId, children }: UserRealtimeProps) => (
  <CentrifugeProvider
    configuration={{
      session: { id: userId },
      transport: "wss://realtime.example.com/connection/websocket",
      options: { getToken: getConnectionToken },
    }}
  >
    {children}
  </CentrifugeProvider>
);
```

A new `getToken` or `getSubscriptionOptions` changes nothing until `session.id` changes; a test in this package asserts that a running subscription keeps the first callback. Read rotating values at call time, as `getConnectionToken` does, and change `session.id` when the identity changes. Source: docs/configuration.md#when-configuration-is-read.

### MEDIUM: Disconnecting the client on sign-out

`useCentrifuge()?.disconnect()` stops the client without telling the provider, so hooks still count as consumers. Nothing reconnects until `session.id` changes, or until `session.enabled` turns from false back to `true`. Set `session.enabled` to `false`. Source: docs/hooks.md#usecentrifuge.

## Completion

- Drop the network while connected. Expect the reconnect to reuse the current connection token; a token request on every reconnect means `getToken` is called for something other than a missing or expired token.
- Issue a short-lived token. Expect the connection to survive past its expiry and the refresh to send the current access token; an old token means a callback captured it from a render.
- Make the token endpoint return 401. Expect `useConnectionState()` to stay `disconnected` with no further token requests; repeated requests mean a plain error where `UnauthorizedError` belongs.
- Make it return 503. Expect retries with backoff; no retry means `UnauthorizedError` is thrown for transient failures.
- Sign out. Expect the socket to close, and a token request after it to get a 401 that is not retried.
- Request a subscription token for a channel the user may not read. Expect a 403 from your server; a token means the endpoint skips the channel check.
