# Show why the server refused a channel

Use `useSubscriptionEvent` for a native event's context, such as an unsubscribe code and reason.

```tsx
import { unsubscribedCodes } from "centrifuge";
import type { UnsubscribedContext } from "centrifuge";
import { useState } from "react";
import { useSubscriptionEvent } from "react-centrifugo";

type ChannelRefusalProps = { channel: string };

export const ChannelRefusal = ({ channel }: ChannelRefusalProps) => {
  const [refusal, setRefusal] = useState<UnsubscribedContext | null>(null);

  useSubscriptionEvent(channel, "unsubscribed", (context) => {
    if (context.code === unsubscribedCodes.unsubscribeCalled) {
      setRefusal(null);
      return;
    }

    setRefusal(context);
  });
  useSubscriptionEvent(channel, "subscribed", () => {
    setRefusal(null);
  });

  if (refusal === null) {
    return null;
  }

  return (
    <p role="alert">
      {refusal.reason} ({refusal.code})
    </p>
  );
};
```

- It takes a channel, an event name, a handler and an optional `{ enabled }`, and forwards Centrifugo's own context.
- The events are:
  - `state`
  - `subscribing`
  - `subscribed`
  - `unsubscribed`
  - `publication`
  - `join`
  - `leave`
  - `error`
- It demands the channel itself, so it opens the subscription like `useChannel`.
- `unsubscribedCodes.unsubscribeCalled` is not a refusal: the provider released the subscription, on sign-out or an account switch. Every other code comes from the server or from `UnauthorizedError`.
- Events are not replayed. A listener mounted after the subscription settled sees only later transitions, so read the current state from `useChannelStatus`.
