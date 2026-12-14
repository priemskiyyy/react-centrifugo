# Server rendering and Next.js

Server rendering opens no socket:

- the connecting effect never runs;
- `useConnectionState` reads `disconnected`;
- `useChannelStatus` reads `detached`;
- `useCentrifuge` reads `null`;
- `useChannel` callbacks do not run.

Hydration starts from the same values, so markup matches, and the connection starts after mount.

## Wrap the provider in a client component

The bundle keeps `"use client"`. Configuration with functions, such as `options.getToken` or `getSubscriptionOptions`, cannot cross from a server component to a client component. Wrap the provider in your own client component:

```tsx
// src/RealtimeBoundary.tsx
"use client";

import type { ReactNode } from "react";
import { CentrifugeProvider } from "react-centrifugo";

const getConnectionToken = async () => {
  const response = await fetch("/api/realtime/token", { method: "POST" });
  const body: unknown = await response.json();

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

type RealtimeBoundaryProps = {
  accountId: string;
  children: ReactNode;
};

export const RealtimeBoundary = ({
  accountId,
  children,
}: RealtimeBoundaryProps) => (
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

The server component renders `<RealtimeBoundary accountId={accountId}>` and passes only serializable props.
