import { type AuthenticationJSON, server } from "@passwordless-id/webauthn";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  AssertionRefused,
  type ChallengePurpose,
  ChallengeRefused,
  NoBackup,
  type PasskeyAssertion,
  PasskeyChallenge,
} from "../contract";
import { Backups, type StoredBackup } from "./Backups.server";
import type { StoreFailure } from "./Directory.server";
import { WalletSettings } from "./settings.server";

const ClientData = Schema.fromJsonString(
  Schema.Struct({ challenge: Schema.String }),
);

export const clientChallenge = (clientDataJSON: string) =>
  Schema.decodeUnknownOption(Schema.StringFromBase64Url)(clientDataJSON).pipe(
    Option.flatMap(Schema.decodeUnknownOption(ClientData)),
    Option.flatMap((data) =>
      Schema.decodeUnknownOption(PasskeyChallenge)(data.challenge),
    ),
  );

export const passkeyAssertionFlow = Effect.gen(function* () {
  const backups = yield* Backups;
  const settings = yield* WalletSettings;

  const allowedOrigin = (origin: string) =>
    settings.passkeyOrigins.includes(origin);

  const redeem = Effect.fn("Wallet.redeemChallenge")(function* (
    clientDataJSON: string,
    purpose: ChallengePurpose,
  ) {
    const challenge = clientChallenge(clientDataJSON);

    if (Option.isNone(challenge)) return Option.none<PasskeyChallenge>();

    return (yield* backups.consume(challenge.value, purpose))
      ? challenge
      : Option.none<PasskeyChallenge>();
  });

  const assertedBackup = Effect.fn("Wallet.assertedBackup")(function* (
    assertion: PasskeyAssertion,
    purpose: ChallengePurpose,
  ): Effect.fn.Return<
    Result.Result<
      { readonly backup: StoredBackup; readonly challenge: PasskeyChallenge },
      ChallengeRefused | NoBackup | AssertionRefused
    >,
    StoreFailure
  > {
    const challenge = yield* redeem(assertion.clientDataJSON, purpose);

    if (Option.isNone(challenge)) return Result.fail(new ChallengeRefused());

    const found = yield* backups.byCredential(assertion.id);

    if (Option.isNone(found)) return Result.fail(new NoBackup());

    const backup = found.value;

    const authenticationJson: AuthenticationJSON = {
      id: assertion.id,
      rawId: assertion.id,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        clientDataJSON: assertion.clientDataJSON,
        authenticatorData: assertion.authenticatorData,
        signature: assertion.signature,
      },
    };

    const verified = yield* Effect.tryPromise(() =>
      server.verifyAuthentication(
        authenticationJson,
        {
          id: backup.credentialId,
          publicKey: backup.publicKey,
          algorithm: backup.algorithm,
          transports: [],
        },
        {
          challenge: challenge.value,
          origin: allowedOrigin,
          userVerified: true,
          counter: backup.counter,
        },
      ),
    ).pipe(Effect.option);

    if (Option.isNone(verified)) return Result.fail(new AssertionRefused());

    yield* backups.advance(backup.credentialId, verified.value.counter);

    return Result.succeed({ backup, challenge: challenge.value });
  });

  return { assertedBackup };
});
