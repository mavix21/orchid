import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  AccountAddress,
  type AssertionRefused,
  type ChallengeRefused,
  type NoBackup,
  type PasskeyAssertion,
  PasskeyChallenge,
  type ServerFailure,
} from "../contract";
import { Backups } from "./Backups.server";
import { concealFailure } from "./failures.server";
import { passkeyAssertionFlow } from "./passkey-assertion.server";

export class ConsentVerified extends Schema.TaggedClass<ConsentVerified>()(
  "ConsentVerified",
  { address: AccountAddress, challenge: PasskeyChallenge },
) {}

export type ConsentCheck =
  | ConsentVerified
  | NoBackup
  | AssertionRefused
  | ChallengeRefused;

export class PasskeyConsent extends Context.Service<
  PasskeyConsent,
  {
    readonly challenge: Effect.Effect<PasskeyChallenge, ServerFailure>;
    verify(
      assertion: PasskeyAssertion,
    ): Effect.Effect<ConsentCheck, ServerFailure>;
  }
>()("@workspace/wallet/server/PasskeyConsent") {
  static readonly layer = Layer.effect(
    PasskeyConsent,
    Effect.gen(function* () {
      const backups = yield* Backups;
      const { assertedBackup } = yield* passkeyAssertionFlow;

      const verify = Effect.fn("PasskeyConsent.verify")(function* (
        assertion: PasskeyAssertion,
      ) {
        return Result.match(yield* assertedBackup(assertion, "consent"), {
          onFailure: (refusal) => refusal,
          onSuccess: ({ backup, challenge }) =>
            new ConsentVerified({
              address: backup.profile.address,
              challenge,
            }),
        });
      });

      return PasskeyConsent.of({
        challenge: backups
          .issue("consent")
          .pipe(Effect.catchCause(concealFailure)),
        verify: (assertion) =>
          verify(assertion).pipe(Effect.catchCause(concealFailure)),
      });
    }),
  ).pipe(Layer.provide(Backups.layer));
}
