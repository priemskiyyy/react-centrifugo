# react-centrifugo — Skill Spec

react-centrifugo is the React binding for Centrifugo: one provider owns the only Centrifuge client for a session, and hooks hold shared channel subscriptions, report connection and channel state, and expose the native client for presence, history, publish and RPC. Since 0.3 the channel hooks come from `@priemskiyyy/simulcast-react` 0.4 over the simulcast Centrifugo adapter. The skills teach how to keep one client and one subscription per channel, to supply credentials through callbacks that read at call time, to read state from the hooks instead of copying it from events, and to decode publications at the channel.

## Domains

| Domain                     | Description                                                                                        | Skills                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Setting up the client      | The provider, its sessions, the registered client type, server rendering and React Native.         | centrifuge-provider                       |
| Connection and credentials | Connection and subscription tokens, refresh, refusals, connection state and native client events.  | realtime-authentication, connection-state |
| Consuming channels         | Publication hooks, shared subscriptions and their cleanup, channel status and subscription events. | subscribe-to-channels                     |
| Typed events               | Payload types, event maps with a decoder, and generated per-event hooks.                           | typed-events                              |
| Centrifugo's native API    | Presence, history, recovery gaps, publish and RPC on the native client.                            | presence-and-history                      |
| Testing                    | Tests for components that use the hooks.                                                           | test-realtime-components (planned)        |

## Skill Inventory

| Skill                   | Type      | Domain     | Package                   | Failure modes |
| ----------------------- | --------- | ---------- | ------------------------- | ------------- |
| centrifuge-provider     | framework | setup      | packages/react-centrifugo | 7             |
| realtime-authentication | framework | connection | packages/react-centrifugo | 6             |
| subscribe-to-channels   | framework | channels   | packages/react-centrifugo | 8             |
| connection-state        | framework | connection | packages/react-centrifugo | 4             |
| typed-events            | framework | events     | packages/react-centrifugo | 6             |
| presence-and-history    | framework | native-api | packages/react-centrifugo | 7             |

## Failure Mode Inventory

### centrifuge-provider (7 failure modes)

| #   | Mistake                                                  | Priority | Source                                           |
| --- | -------------------------------------------------------- | -------- | ------------------------------------------------ |
| 1   | Creating a Centrifuge client yourself                    | HIGH     | docs/hooks.md#usecentrifuge                      |
| 2   | A provider per page, route or feature                    | HIGH     | src/context/CentrifugeProvider.tsx               |
| 3   | An unstable `session.id`                                 | HIGH     | src/context/CentrifugeProvider.tsx               |
| 4   | Expecting a running client to pick up new configuration  | HIGH     | docs/configuration.md#when-configuration-is-read |
| 5   | Reconnecting with a `key` or driving the client directly | HIGH     | docs/configuration.md#sessions                   |
| 6   | Casting `publication.native` instead of registering      | MEDIUM   | docs/hooks.md#native-types                       |
| 7   | Using the native client before the session exists        | MEDIUM   | docs/server-rendering.md                         |

### realtime-authentication (6 failure modes)

| #   | Mistake                                      | Priority | Source                                           |
| --- | -------------------------------------------- | -------- | ------------------------------------------------ |
| 1   | Signing whatever channel the client asks for | CRITICAL | docs/configuration.md#authentication             |
| 2   | A token captured from a render               | HIGH     | docs/configuration.md#when-configuration-is-read |
| 3   | A static `token` without `getToken`          | HIGH     | centrifuge `Options.token`                       |
| 4   | A plain error when the user is signed out    | HIGH     | centrifuge `UnauthorizedError`                   |
| 5   | New credentials passed to a running session  | HIGH     | docs/configuration.md#when-configuration-is-read |
| 6   | Disconnecting the client on sign-out         | MEDIUM   | docs/hooks.md#usecentrifuge                      |

### subscribe-to-channels (8 failure modes)

| #   | Mistake                                               | Priority | Source                                        |
| --- | ----------------------------------------------------- | -------- | --------------------------------------------- |
| 1   | Managing a Centrifuge subscription in an effect       | HIGH     | docs/hooks.md#usecentrifuge                   |
| 2   | Calling the hook conditionally                        | HIGH     | docs/configuration.md#per-hook-enabling       |
| 3   | Expecting `useChannelStatus` to open the channel      | HIGH     | docs/hooks.md#usechannelstatus                |
| 4   | Reading Centrifugo fields from the publication itself | HIGH     | CHANGELOG.md                                  |
| 5   | Treating `error === null` as healthy                  | HIGH     | docs/error-handling.md                        |
| 6   | Memoizing handlers to avoid resubscribing             | MEDIUM   | docs/hooks.md                                 |
| 7   | A handler that returns a value                        | MEDIUM   | simulcast-react `PublicationHandler`          |
| 8   | Relying on an error boundary for handler failures     | MEDIUM   | docs/error-handling.md#where-failures-surface |

### connection-state (4 failure modes)

| #   | Mistake                                          | Priority | Source                            |
| --- | ------------------------------------------------ | -------- | --------------------------------- |
| 1   | Rebuilding the state from events                 | HIGH     | docs/hooks.md#useclientevent      |
| 2   | Reconnecting by hand                             | HIGH     | docs/error-handling.md#reconnects |
| 3   | Showing "offline" for `disconnected`             | MEDIUM   | docs/server-rendering.md          |
| 4   | Expecting `useCentrifuge` to change on reconnect | MEDIUM   | docs/hooks.md#usecentrifuge       |

### typed-events (6 failure modes)

| #   | Mistake                                                  | Priority | Source                                   |
| --- | -------------------------------------------------------- | -------- | ---------------------------------------- |
| 1   | Creating event hooks without a decoder                   | HIGH     | docs/typed-events.md#write-the-decoder   |
| 2   | Decoding `data` as if it were the publication's payload  | HIGH     | CHANGELOG.md                             |
| 3   | Switching on a type field and casting in `useChannel`    | HIGH     | docs/typed-events.md                     |
| 4   | Treating the generic as validation                       | HIGH     | docs/getting-started.md#type-the-payload |
| 5   | Calling `createChannelEventHooks` inside a component     | MEDIUM   | docs/typed-events.md                     |
| 6   | Generating without `runtime`, or editing generated files | MEDIUM   | docs/codegen.md                          |

### presence-and-history (7 failure modes)

| #   | Mistake                                                                      | Priority | Source                                                |
| --- | ---------------------------------------------------------------------------- | -------- | ----------------------------------------------------- |
| 1   | Polling presence on a timer                                                  | HIGH     | centrifuge `SubscriptionOptions.joinLeave`            |
| 2   | Calling the API before the client or the subscription exists                 | HIGH     | docs/hooks.md#usecentrifuge                           |
| 3   | Fetching history once on mount                                               | HIGH     | docs/error-handling.md#recovering-missed-publications |
| 4   | Treating `recovered === false` as proof of loss, or `true` as a full history | HIGH     | docs/hooks.md#usechannelstatus                        |
| 5   | Creating a subscription to call `presence()` or `history()` on it            | HIGH     | docs/hooks.md#usecentrifuge                           |
| 6   | Expecting join/leave events without `joinLeave`                              | MEDIUM   | centrifuge `SubscriptionEvents.join`                  |
| 7   | Deduplicating by payload instead of offset                                   | MEDIUM   | centrifuge `PublicationContext.offset`                |

## Tensions

| Tension                                                        | Skills                                                          | Implication                                                                                                                                 |
| -------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Configuration captured per session versus rotating credentials | centrifuge-provider ↔ realtime-authentication                   | Code that passes the current token as a prop or closure ships a client that refreshes with a stale token; callbacks must read at call time. |
| Passive status versus demand                                   | subscribe-to-channels ↔ presence-and-history ↔ connection-state | A status-only component stays `detached` unless something demands the channel, and presence or history loaders must wait for `subscribed`.  |

## Cross-References

| From                    | To                      | Reason                                                                       |
| ----------------------- | ----------------------- | ---------------------------------------------------------------------------- |
| realtime-authentication | subscribe-to-channels   | A refused subscription token surfaces as an `unsubscribed` channel.          |
| presence-and-history    | subscribe-to-channels   | History reloads key on `useChannelStatus` state and `recovered`.             |
| typed-events            | subscribe-to-channels   | Event hooks are `useChannel` underneath, with the same lifecycle.            |
| connection-state        | realtime-authentication | An unauthorized disconnect is final until the provider starts a new session. |

## Subsystems & Reference Candidates

| Skill               | Subsystems                                         | Reference candidates |
| ------------------- | -------------------------------------------------- | -------------------- |
| centrifuge-provider | server rendering, React Native, simulcast devtools | —                    |
| typed-events        | simulcast-codegen                                  | —                    |

## Remaining Gaps

| Skill                    | Question                                                                                                    | Status |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- | ------ |
| test-realtime-components | Write the skill for testing components that use the hooks.                                                  | open   |
| centrifuge-provider      | Document in docs/hooks.md that the `Register` augmentation needs `@priemskiyyy/simulcast-react` resolvable. | open   |
| presence-and-history     | Check presence, history, publish and RPC examples against a live Centrifugo server.                         | open   |

## Recommended Skill File Structure

- **Framework skills:** centrifuge-provider, realtime-authentication, subscribe-to-channels, connection-state, typed-events, presence-and-history (all React)
- **Planned:** test-realtime-components
- **Reference files:** none yet; every skill stays under 300 lines

## Composition Opportunities

| Library                         | Integration points                                   | Composition skill needed?          |
| ------------------------------- | ---------------------------------------------------- | ---------------------------------- |
| @priemskiyyy/simulcast-react    | Channel hooks, `Register`, `createChannelEventHooks` | no: re-exported and taught here    |
| @priemskiyyy/simulcast-codegen  | Generated per-event hooks with `runtime`             | no: covered by typed-events        |
| @priemskiyyy/simulcast-devtools | Development panel inside the provider                | no: covered by centrifuge-provider |

## Coverage and batch history

### Batch 1 — 2026-12-14, react-centrifugo 0.3.0, source revision 92d74b7

- **Scope:** 6 framework skills for the one package, covering setup, credentials, channels, connection state, typed events and the native API. Testing is a planned entry. The 0.2 to 0.3 migration is taught only where old habits fail (publication fields under `native`, decoders receiving the whole publication); a migration skill was not written because CHANGELOG.md covers it.
- **Sources:** every claim was read against packages/react-centrifugo/src, docs/, CHANGELOG.md, the simulcast 0.4.0 sources (tag e564506, identical to the published core, react and Centrifugo adapter builds), centrifuge 5.7.2 (`build/index.mjs`, `types.d.ts`) and the installed simulcast-codegen and simulcast-devtools builds.
- **Decisions:**
  - All six skills are `type: framework` with `framework: react`; `requires` stays inside the package, because `@priemskiyyy/simulcast-react` ships no skills to point at.
  - The skills tell pnpm users to add `@priemskiyyy/simulcast-react` as a direct dependency for the `Register` augmentation. A pnpm consumer of the packed tarball reported TS2664 and an `unknown` `publication.native` without it, and compiled cleanly with it.
  - Three correct-pattern fences (the `Register` augmentation and the two that read `publication.native.offset`) are marked `no-check`. Intent's validator resolves react-centrifugo to `src/` from the repository root, where the internal `src/*` imports and the transitive augmentation target do not resolve, so it reports errors the published package does not have. The strict harness below still compiles them, so no example was weakened.
  - The devtools example leaves the development-only gate to the prose (`import.meta.env.DEV` with Vite), so the fence needs no bundler types.
  - The docs gap on the augmentation requirement is recorded rather than fixed here, because it adds guidance instead of correcting a false statement.
- **Checks:**
  - `intent maintainer validate`: 6 skill files pass.
  - All 38 ts and tsx fences compiled under `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `verbatimModuleSyntax` against the built package, with the client type registered and earlier `// src/...` fences available to later ones; 0 diagnostics. The 3 fences marked `no-check` for Intent were compiled too. Mutations were reported: a misspelled option, import, prop and type in centrifuge-provider, a misspelled augmentation module and client type, and a misspelled `native.offset` in both fences that read it. Removing the registration produced 3 diagnostics, so the fixture matters.
  - 8 vitest tests confirmed the behaviour claims: event hooks without a decoder ignore Centrifugo publications; a permanent refusal leaves the channel `unsubscribed` with `error: null` and stays refused while another consumer holds it; a subscription or connection `UnauthorizedError` stops retrying with the unauthorized code; plain token errors are retried with `subscribeToken` and `connectToken` errors; re-enabling a session reuses the callbacks captured for its id; `useConnectionState`'s callback skips the current value. 3 type contracts (`@ts-expect-error`) confirmed that event maps reject unknown channels and mismatched parsers, and that handlers returning a value do not compile.
  - An independent review of every claim against the sources found 7 problems, all fixed: disconnecting the native client does not block a later session change; an in-flight subscription token refresh that fails with a plain error is retried after sign-out; reconnects reuse the connection token rather than requesting one per connection; a refused channel keeps an earlier error; a `disconnected` handler only sees final stops, and replacing the session loses recovery positions; codegen checks only the files it would write or remove; a first subscription with `since` can recover. docs/configuration.md, docs/hooks.md and docs/error-handling.md were corrected with them, together with two earlier findings: 0.3 passes options and callbacks to Centrifuge unchanged, and configuration is captured per `session.id`.
- **Remaining work:** the test-realtime-components skill (needs a decision between Centrifuge prototype mocks and the simulcast mock adapter); the augmentation note in docs/hooks.md; a live-server check of the presence and history examples.
