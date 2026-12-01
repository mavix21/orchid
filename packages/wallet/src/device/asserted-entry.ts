import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import type { PasskeyAssertion, PasskeyChallenge } from "../contract";
import {
  AssertionIntent,
  AssertionRejected,
  verifyPinnedAssertion,
} from "./assertion";
import type { SealedDevice } from "./key-store";
import { NoWallet, UnsupportedDevice } from "./outcomes";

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
