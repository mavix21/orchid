import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import {
  ChallengeIssued,
  type PasskeyAssertion,
  type PasskeyChallenge,
  type WalletPort,
} from "../contract";
import {
  AssertionIntent,
  AssertionRejected,
  verifyPinnedAssertion,
} from "./assertion";
import type { SealedDevice } from "./key-store";
import { NoWallet, SessionConfirmed, UnsupportedDevice } from "./outcomes";

export const assertedEntry = <A, E>(
  device: SealedDevice | undefined,
  issued: PasskeyChallenge,
  proceed: (assertion: PasskeyAssertion) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    if (device === undefined) return new UnsupportedDevice();

    const sealed = yield* device.store.readSealed();

    if (Option.isNone(sealed)) return new NoWallet();

    const verified = yield* verifyPinnedAssertion(
      device.ceremony,
      device.relyingParty(),
      sealed.value.credential,
      AssertionIntent.Entry(),
      issued,
    );

    return yield* Match.valueTags(verified, {
      EntryVerified: ({ assertion }) => proceed(assertion),
      OperationVerified: () => Effect.succeed(new AssertionRejected()),
      PrfOutputMissing: () => Effect.succeed(new AssertionRejected()),
      WrongCredential: Effect.succeed,
      AssertionRejected: Effect.succeed,
    });
  });

export const settledEntry = <A, E>(
  device: SealedDevice | undefined,
  issued: PasskeyChallenge,
  proceed: (assertion: PasskeyAssertion) => Effect.Effect<A, E>,
) =>
  assertedEntry(device, issued, proceed).pipe(
    Effect.catchTag("KeyStoreUnavailable", () =>
      Effect.succeed(new UnsupportedDevice()),
    ),
    Effect.catch((failure) => Effect.succeed(failure)),
  );

export function deviceSession(
  port: Pick<WalletPort, "sessionChallenge" | "beginSession">,
  device: SealedDevice | undefined,
) {
  const challenge = Effect.fn("Device.sessionChallenge")(function* () {
    return new ChallengeIssued({ challenge: yield* port.sessionChallenge() });
  });

  const confirm = Effect.fn("Device.confirmSession")(function* (
    issued: PasskeyChallenge,
  ) {
    return yield* assertedEntry(device, issued, (assertion) =>
      port.beginSession(assertion).pipe(
        Effect.map((step) =>
          Match.valueTags(step, {
            SessionBegun: () => new SessionConfirmed(),
            NoBackup: (refusal) => refusal,
            AssertionRefused: (refusal) => refusal,
            ChallengeRefused: (refusal) => refusal,
          }),
        ),
      ),
    );
  });

  return { challenge, confirm };
}
