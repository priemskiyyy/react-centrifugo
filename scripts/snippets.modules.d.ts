// The application modules the examples import. A script file, not a module,
// so each block declares a module instead of augmenting one. Keep them to what
// the documentation and the skills use.
declare module "src/realtime/events" {
  export type Message = { id: string; text: string };
  export type Events = {
    "message.created": {
      channel: `rooms:${string}`;
      payload: Message;
    };
    "presence.changed": {
      channel: `rooms:${string}`;
      payload: { online: number };
    };
  };
}

declare module "src/realtime/Events" {
  export * from "src/realtime/events";
}

declare module "src/realtime/useChannelEvent" {
  import type { createChannelEventHooks } from "react-centrifugo";
  import type { Events } from "src/realtime/events";

  export const useChannelEvent: ReturnType<
    typeof createChannelEventHooks<Events>
  >["useChannelEvent"];
}

declare module "src/hooks/generated" {
  import type {
    ChannelInput,
    PublicationHandler,
    UseChannelOptions,
  } from "react-centrifugo";
  import type { Events } from "src/realtime/events";

  type MessageCreated = Events["message.created"];

  export const useMessageCreated: (
    channel: ChannelInput<MessageCreated["channel"]>,
    onEvent: PublicationHandler<MessageCreated["payload"]>,
    options?: UseChannelOptions<MessageCreated["payload"]>,
  ) => void;
}

declare module "src/realtime/tokens" {
  export const parseToken: (body: unknown) => string;
  export const getConnectionToken: () => Promise<string>;
  export const getSubscriptionToken: (channel: string) => Promise<string>;
}

declare module "src/realtime/connectionToken" {
  export const getConnectionToken: () => Promise<string>;
}

declare module "src/auth/session" {
  export const setAccessToken: (token: string | null) => void;
  export const readAccessToken: () => string | null;
}

declare module "src/server/auth" {
  export const readUserId: (request: Request) => Promise<string | null>;
  export const canReadChannel: (
    userId: string,
    channel: string,
  ) => Promise<boolean>;
  export const signSubscriptionToken: (
    userId: string,
    channel: string,
  ) => Promise<string>;
}

declare module "src/RealtimeRoot" {
  import type { ReactNode } from "react";

  export const RealtimeRoot: (props: {
    accountId: string | null;
    children: ReactNode;
  }) => ReactNode;
}
