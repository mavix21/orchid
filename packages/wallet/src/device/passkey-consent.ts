import * as Effect from "effect/Effect";
import type {
  PasskeyAssertion,
  PasskeyChallenge,
  WalletUnavailable,
} from "../contract";
import { assertedEntry } from "./asserted-entry";
import type { SealedDevice } from "./key-store";
import type { SessionRefusal } from "./outcomes";
import { settle } from "./settle";

export const confirmPasskeyConsent = <A>(
  device: SealedDevice | undefined,
  issued: PasskeyChallenge,
  submit: (assertion: PasskeyAssertion) => Effect.Effect<A, WalletUnavailable>,
): Effect.Effect<A | SessionRefusal> =>
  settle(
    assertedEntry(device, issued, submit).pipe(
      Effect.catchTag("CorruptDeviceWallet", (damaged) =>
        Effect.succeed(damaged),
      ),
    ),
  );
