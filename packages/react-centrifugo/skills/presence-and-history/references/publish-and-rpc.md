# Publish and call RPC from event handlers

Call `publish` and `rpc` on the native client from event handlers, guarded against a missing client.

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

    await client.rpc("rooms.markRead", { room });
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

- `publish` sends through Centrifugo, and the server decides whether clients may publish to that channel.
- `rpc` reaches the server's RPC handler and resolves with its `data`. That `data` is untyped, so parse it before use.
- All of these methods return promises that reject on server errors and timeouts, so every call needs a `.catch`.
