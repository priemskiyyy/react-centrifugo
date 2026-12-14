// Names an example may use without declaring them. They stand for the
// reader's own application: the props a component receives and the functions
// it already has.
import type { QueryClient } from "@tanstack/react-query";
import type { Centrifuge, PresenceResult } from "centrifuge";
import type { ReactNode } from "react";
import type { CentrifugeConfiguration } from "react-centrifugo";

declare global {
  type Message = { id: string; text: string };
  type Envelope = { name: string; body: unknown };

  const configuration: CentrifugeConfiguration;
  // Not null: the examples that use it teach other mistakes than a missing
  // guard on `useCentrifuge()`.
  const client: Centrifuge;
  const queryClient: QueryClient;
  const App: () => ReactNode;
  const Room: () => ReactNode;
  const channel: string;
  const room: string;
  const roomId: string;
  const isOpen: boolean;
  const isRoomOpen: boolean;
  const response: Response;
  const messageSchema: { parse: (data: unknown) => Message };
  const onMessage: (message: Message) => void;
  const onTyping: (data: unknown) => void;
  const onUpdate: (offset: number | undefined) => void;
  const onRefused: () => void;
  const showPresence: (result: PresenceResult) => void;
  const save: (message: unknown) => Promise<void>;
  const reportToSentry: (error: unknown) => void;
  const refetchRoom: () => void;
}
