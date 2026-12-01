import * as Effect from "effect/Effect";
import type { WalletUnavailable } from "../contract";
import type { KeyStoreUnavailable } from "./key-store";
import { UnsupportedDevice } from "./outcomes";
import type { PasskeyCancelled, PasskeyFailed } from "./passkeys";

export const settle = <A>(
  program: Effect.Effect<
    A,
    KeyStoreUnavailable | WalletUnavailable | PasskeyCancelled | PasskeyFailed
  >,
) =>
  program.pipe(
    Effect.catchTags({
      KeyStoreUnavailable: () => Effect.succeed(new UnsupportedDevice()),
      Offline: (failure) => Effect.succeed(failure),
      ServerUnreachable: (failure) => Effect.succeed(failure),
      LedgerUnreachable: (failure) => Effect.succeed(failure),
      ServiceFailed: (failure) => Effect.succeed(failure),
      SessionRequired: (failure) => Effect.succeed(failure),
      RateLimited: (failure) => Effect.succeed(failure),
      InvalidResponse: (failure) => Effect.succeed(failure),
      PasskeyCancelled: (cancelled) => Effect.succeed(cancelled),
      PasskeyFailed: (failed) => Effect.succeed(failed),
    }),
  );
