import { type RegistrationJSON, server } from "@passwordless-id/webauthn";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  type Approval,
  BackupEnrollment,
  BackupFound,
  ChallengeIssued,
  ChallengeRefused,
  type EnrollStep,
  type EnrollmentChallengeStep,
  type HumanCheckToken,
  type Opened,
  type OpeningPending,
  type PasskeyAssertion,
  type PasskeyChallenge,
  RegistrationRefused,
  SealedPhrase,
  SessionBegun,
  WalletClaim,
} from "../contract";
import { Backups, type StoredBackup } from "./Backups.server";
import type { ChainUnreachable } from "./Chain.server";
import { Directory, type StoreFailure } from "./Directory.server";
import { Principal } from "./Principal.server";
import { HumanCheck, type HumanCheckUnavailable } from "./HumanCheck.server";
import {
  clientChallenge,
  passkeyAssertionFlow,
} from "./passkey-assertion.server";
import { openingFlow } from "./wallet-opening.server";
import { WalletSettings } from "./settings.server";
import { type Binding, unavailability } from "./username-standing.server";

const verifiableAlgorithm = Schema.Literals(["ES256", "RS256"]);

export const backupFlow = Effect.gen(function* () {
  const { openWith, admittedApplicant, newOpeningRefusal } = yield* openingFlow;
  const { assertedBackup } = yield* passkeyAssertionFlow;
  const backups = yield* Backups;
  const directory = yield* Directory;
  const humanCheck = yield* HumanCheck;
  const principal = yield* Principal;
  const settings = yield* WalletSettings;

  const allowedOrigin = (origin: string) =>
    settings.passkeyOrigins.includes(origin);

  const verifyEnrollment = (
    enrollment: BackupEnrollment,
    expectedChallenge: PasskeyChallenge,
  ) => {
    const { registration } = enrollment;

    const registrationJson: RegistrationJSON = {
      id: registration.id,
      rawId: registration.id,
      type: "public-key",
      clientExtensionResults: {},
      user: { name: `@${enrollment.username}` },
      response: {
        clientDataJSON: registration.clientDataJSON,
        authenticatorData: registration.authenticatorData,
        attestationObject: registration.attestationObject,
        publicKey: registration.publicKey,
        publicKeyAlgorithm: registration.publicKeyAlgorithm,
        transports: [...registration.transports],
      },
    };

    return Effect.tryPromise(() =>
      server.verifyRegistration(registrationJson, {
        challenge: expectedChallenge,
        origin: allowedOrigin,
        userVerified: true,
      }),
    ).pipe(
      Effect.option,
      Effect.map(
        Option.flatMap((verified) =>
          Schema.decodeUnknownOption(verifiableAlgorithm)(
            verified.credential.algorithm,
          ).pipe(
            Option.map((algorithm) => ({
              publicKey: verified.credential.publicKey,
              algorithm,
              counter: verified.authenticator.counter,
            })),
          ),
        ),
      ),
    );
  };

  const matchesCommittedBackup = (
    existing: StoredBackup,
    enrollment: BackupEnrollment,
    publicKey: string,
    algorithm: StoredBackup["algorithm"],
    submittedSealed: typeof SealedPhrase.Encoded,
  ) => {
    const storedSealed = Schema.encodeSync(SealedPhrase)(existing.sealed);

    return (
      existing.profile.address === enrollment.address &&
      existing.profile.username === enrollment.username &&
      existing.publicKey === publicKey &&
      existing.algorithm === algorithm &&
      storedSealed.iv === submittedSealed.iv &&
      storedSealed.ciphertext === submittedSealed.ciphertext
    );
  };

  const enrollmentChallenge = Effect.fn("Wallet.enrollmentChallenge")(
    function* (
      claim: WalletClaim,
      token: Option.Option<HumanCheckToken>,
    ): Effect.fn.Return<
      EnrollmentChallengeStep,
      StoreFailure | HumanCheckUnavailable | ChainUnreachable
    > {
      const refused = unavailability(yield* directory.available(claim));

      if (Option.isSome(refused)) return refused.value;

      const verdict = yield* humanCheck.verify(token);

      if (Option.isSome(verdict)) return verdict.value;

      const unsponsored = yield* newOpeningRefusal;

      if (Option.isSome(unsponsored)) return unsponsored.value;

      return new ChallengeIssued({
        challenge: yield* backups.issueEnrollment(claim.address),
      });
    },
  );

  const enroll = Effect.fn("Wallet.enroll")(function* (
    enrollment: BackupEnrollment,
    approval: Approval,
  ): Effect.fn.Return<EnrollStep, StoreFailure | ChainUnreachable> {
    const { registration } = enrollment;
    const parsedChallenge = clientChallenge(registration.clientDataJSON);

    if (Option.isNone(parsedChallenge)) return new ChallengeRefused();

    const challenge = parsedChallenge.value;
    const verified = yield* verifyEnrollment(enrollment, challenge);

    if (Option.isNone(verified))
      return (yield* backups.consume(challenge, "enrollment"))
        ? new RegistrationRefused()
        : new ChallengeRefused();

    const { publicKey, algorithm, counter } = verified.value;
    const sealed = Schema.encodeSync(SealedPhrase)(enrollment.sealed);

    const claim = new WalletClaim({
      username: enrollment.username,
      address: enrollment.address,
    });

    const matches = (stored: StoredBackup) =>
      matchesCommittedBackup(stored, enrollment, publicKey, algorithm, sealed);

    const existing = yield* backups.byCredential(registration.id);

    if (Option.isSome(existing) && !matches(existing.value))
      return new ChallengeRefused();

    if (Option.isNone(existing) && (yield* directory.bound(claim)))
      return new ChallengeRefused();

    const consumedHere = yield* Ref.make(false);

    const binding: Binding = {
      check: Effect.succeed(Option.none()),
      alongside: (tx) =>
        backups
          .commitEnrollment(tx, challenge, {
            credentialId: registration.id,
            address: enrollment.address,
            publicKey,
            algorithm,
            counter,
            iv: sealed.iv,
            ciphertext: sealed.ciphertext,
          })
          .pipe(Effect.tap(() => Ref.set(consumedHere, true))),
    };

    const step = yield* openWith(
      claim,
      Option.some(approval),
      binding,
      Option.isSome(existing)
        ? Effect.succeed(Option.none())
        : admittedApplicant(claim.address),
    );

    const committed = Effect.fn("Wallet.enrollmentCommitted")(function* (
      opened: OpeningPending | Opened,
    ) {
      const [bound, stored] = yield* Effect.all([
        directory.bound(claim),
        backups.byCredential(registration.id),
      ]);

      if (!bound || !Option.exists(stored, matches))
        return new ChallengeRefused();

      if (yield* Ref.get(consumedHere))
        yield* principal.grant(enrollment.address, registration.id);

      return opened;
    });

    return yield* Match.valueTags(step, {
      OpeningPending: committed,
      Opened: committed,
      HumanCheckRefused: () => Effect.succeed(new ChallengeRefused()),
      OpeningDraft: Effect.succeed,
      UsernameTaken: Effect.succeed,
      AddressBound: Effect.succeed,
      InvalidAddress: Effect.succeed,
      NotSponsored: Effect.succeed,
      SponsorshipUnavailable: Effect.succeed,
    });
  });

  const signedIn = Effect.fn("Wallet.signedIn")(function* (
    assertion: PasskeyAssertion,
    purpose: "restore" | "session",
  ) {
    const asserted = yield* assertedBackup(assertion, purpose);

    return yield* Result.match(asserted, {
      onFailure: (refusal) => Effect.succeed(Result.fail(refusal)),
      onSuccess: ({ backup }) =>
        principal
          .grant(backup.profile.address, backup.credentialId)
          .pipe(Effect.as(Result.succeed(backup))),
    });
  });

  const restore = Effect.fn("Wallet.restore")(function* (
    assertion: PasskeyAssertion,
  ) {
    return Result.match(yield* signedIn(assertion, "restore"), {
      onFailure: (refusal) => refusal,
      onSuccess: (backup) =>
        new BackupFound({
          profile: backup.profile,
          sealed: backup.sealed,
          publicKey: backup.publicKey,
          algorithm: backup.algorithm,
        }),
    });
  });

  const beginSession = Effect.fn("Wallet.beginSession")(function* (
    assertion: PasskeyAssertion,
  ) {
    return Result.match(yield* signedIn(assertion, "session"), {
      onFailure: (refusal) => refusal,
      onSuccess: () => new SessionBegun(),
    });
  });

  return {
    restoreChallenge: () => backups.issue("restore"),
    sessionChallenge: () => backups.issue("session"),
    enrollmentChallenge,
    enroll,
    restore,
    beginSession,
  };
});
