import "fake-indexeddb/auto";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import {
  BackupEnrollment,
  ChallengeRefused,
  HumanCheckRefused,
  Offline,
  Username,
  WalletClaim,
  type WalletPort,
} from "../src/contract";
import { browserKeyStore } from "../src/device/browser-key-store";
import { memoryPendingStorage } from "../src/device/enrollment-state";
import {
  EnrollmentPending,
  makeEnrollmentEffects,
} from "../src/device/enrollment";
import { Rejected } from "../src/server/Chain.server";
import { Principal, type SessionGrant } from "../src/server/Principal.server";
import { Wallet } from "../src/server/Wallet.server";
import { network } from "../src/device-network";
import {
  clearDatabase,
  relyingParty,
  reopenLocalEnvelope,
} from "./sealed-wallet-fixtures";
import { settlingOpenings } from "./settling-openings";
import { SoftwareAuthenticator } from "./software-authenticator";
import { assertTagged } from "./tagged";

import {
  enrollmentPartsFor,
  withoutReview,
  restoreBackupPhrase,
  tableRows,
} from "./enrollment-fixtures";
import { signingKey } from "./device-fixtures";
import {
  expireAttempt,
  passkeyOrigin,
  reserveSponsor,
  useDisposableDatabase,
  walletWith,
  walletTestLayer,
  world,
} from "./stellar-harness";

useDisposableDatabase();

layer(walletTestLayer, { excludeTestServices: true, concurrent: false })(
  (it) => {
    it.effect(
      "creates a wallet with two passkey prompts and opens it with the second: the username is bound with the signed opening",
      () =>
        Effect.gen(function* () {
          yield* Effect.promise(clearDatabase);

          const wallet = settlingOpenings(yield* Wallet);
          const auth = new SoftwareAuthenticator(passkeyOrigin);

          const tab = makeEnrollmentEffects(
            enrollmentPartsFor(wallet, auth, memoryPendingStorage()),
          );

          world.humanCheckRefused = true;
          expect(yield* tab.start("maria")).toEqual(new HumanCheckRefused());
          expect(auth.registered).toHaveLength(0);
          world.humanCheckRefused = false;

          const started = yield* tab.start("maria");

          assertTagged(started, "EnrollmentPending");
          expect(started.stage).toBe("activate");
          assertTagged(
            Option.getOrThrow(Option.fromNullishOr(started.review)),
            "OpeningReview",
          );
          expect(auth.issued).toHaveLength(0);
          expect(yield* browserKeyStore.readSealed()).toEqual(Option.none());

          const beforeActivation = yield* tableRows;

          expect(beforeActivation.backups).toEqual([]);
          expect(beforeActivation.usernames).toEqual([]);
          expect(world.submitted).toHaveLength(0);

          auth.cancels = true;
          expect((yield* tab.advance(started.review))._tag).toBe(
            "PasskeyCancelled",
          );
          expect(yield* browserKeyStore.readSealed()).toEqual(Option.none());
          expect(world.submitted).toHaveLength(0);
          expect(yield* tab.pending()).toEqual(Option.some(started));

          auth.cancels = false;

          const completed = yield* tab.advance(started.review);

          assertTagged(completed, "WalletEnrolled");
          expect(completed.profile.username).toBe("maria");
          expect(auth.registered).toHaveLength(1);
          expect(auth.issued).toHaveLength(1);
          expect(yield* tab.pending()).toEqual(Option.none());
          expect(world.submitted).toHaveLength(1);

          const persisted = Option.getOrThrow(
            yield* browserKeyStore.readSealed(),
          );

          expect(persisted.public.reserveSponsor).toBe(reserveSponsor);

          const rows = yield* tableRows;

          expect(rows.backups).toHaveLength(1);
          expect(rows.usernames).toHaveLength(1);

          const opened = yield* wallet.overview(completed.profile.address);

          assertTagged(opened, "Holding");
          expect(opened.profile).toEqual(completed.profile);

          const reopened = yield* reopenLocalEnvelope(
            auth.assertions,
            relyingParty,
            persisted.credential,
            persisted.envelope,
            {
              network,
              address: persisted.public.address,
            },
          );

          assertTagged(reopened, "PhraseOpened");

          const localPhrase = Redacted.value(reopened.phrase);
          const restoredBackup = yield* restoreBackupPhrase(wallet, auth);

          expect(signingKey(localPhrase).publicKey()).toBe(
            completed.profile.address,
          );
          expect(restoredBackup.phrase).toBe(localPhrase);
          expect(restoredBackup.profile).toEqual(completed.profile);
          expect((yield* tab.start("pedro"))._tag).toBe("WalletOnDevice");
        }),
    );

    it.effect(
      "installs only one wallet when two tabs activate concurrently and releases only the winner",
      () =>
        Effect.gen(function* () {
          yield* Effect.promise(clearDatabase);

          const wallet = settlingOpenings(yield* Wallet);
          const firstAuth = new SoftwareAuthenticator(passkeyOrigin);
          const secondAuth = new SoftwareAuthenticator(passkeyOrigin);

          const installLock = Semaphore.makeUnsafe(1);

          const exclusive = <A, E>(run: Effect.Effect<A, E>) =>
            installLock.withPermit(run);

          const firstTab = makeEnrollmentEffects(
            enrollmentPartsFor(
              wallet,
              firstAuth,
              undefined,
              relyingParty,
              exclusive,
            ),
          );

          const secondTab = makeEnrollmentEffects(
            enrollmentPartsFor(
              wallet,
              secondAuth,
              undefined,
              relyingParty,
              exclusive,
            ),
          );

          const firstStarted = yield* firstTab.start("maria");
          const secondStarted = yield* secondTab.start("pedro");

          assertTagged(firstStarted, "EnrollmentPending");
          assertTagged(secondStarted, "EnrollmentPending");

          const outcomes = yield* Effect.all(
            [
              firstTab.advance(firstStarted.review),
              secondTab.advance(secondStarted.review),
            ],
            { concurrency: "unbounded" },
          );

          const winner = Option.getOrThrow(
            Option.fromNullishOr(
              outcomes.find(Predicate.isTagged("WalletEnrolled")),
            ),
          );

          expect(outcomes.some(Predicate.isTagged("WalletOnDevice"))).toBe(
            true,
          );
          assertTagged(winner, "WalletEnrolled");

          const persisted = Option.getOrThrow(
            yield* browserKeyStore.readSealed(),
          );

          expect(persisted.public.address).toBe(winner.profile.address);
          expect(world.submitted).toHaveLength(1);
          expect((yield* tableRows).usernames).toHaveLength(1);
          expect((yield* tableRows).backups).toHaveLength(1);
        }),
    );

    it.effect(
      "an enrollment grants a wallet session only on the request that commits its backup",
      () =>
        Effect.gen(function* () {
          yield* Effect.promise(clearDatabase);

          const wallet = yield* Wallet;
          const auth = new SoftwareAuthenticator(passkeyOrigin);
          const grants = new Array<Option.Option<SessionGrant>>();

          const enrollingAtRequest: WalletPort["enroll"] = (
            enrollment,
            approval,
          ) =>
            Effect.gen(function* () {
              const step = yield* (yield* Wallet).enroll(enrollment, approval);

              grants.push(yield* (yield* Principal).issued);
              replayable = [enrollment, approval];

              return step;
            }).pipe(Effect.provide(Layer.fresh(walletWith())), Effect.orDie);

          let replayable: Parameters<WalletPort["enroll"]> | undefined;

          const tab = makeEnrollmentEffects(
            enrollmentPartsFor(
              settlingOpenings({ ...wallet, enroll: enrollingAtRequest }),
              auth,
            ),
          );

          const started = yield* tab.start("maria");

          assertTagged(started, "EnrollmentPending");
          assertTagged(yield* tab.advance(started.review), "WalletEnrolled");

          expect(grants.map(Option.isSome)).toEqual([true]);

          const [enrollment, approval] = Option.getOrThrow(
            Option.fromNullishOr(replayable),
          );

          const replayed = yield* enrollingAtRequest(enrollment, approval);

          expect(replayed._tag).toBe("Opened");
          expect(grants.map(Option.isSome)).toEqual([true, false]);
        }),
    );

    it.effect(
      "resumes a release whose backup commit was lost across reload without another prompt",
      () =>
        Effect.gen(function* () {
          yield* Effect.promise(clearDatabase);

          const wallet = settlingOpenings(yield* Wallet);
          const auth = new SoftwareAuthenticator(passkeyOrigin);
          const pending = memoryPendingStorage();

          let dropCommittedResponse = true;

          const flakyPort: WalletPort = {
            ...wallet,
            enroll: (enrollment, approval) =>
              dropCommittedResponse
                ? wallet
                    .enroll(enrollment, approval)
                    .pipe(Effect.andThen(Effect.fail(new Offline())))
                : wallet.enroll(enrollment, approval),
          };

          const firstTab = makeEnrollmentEffects(
            enrollmentPartsFor(flakyPort, auth, pending),
          );

          const started = yield* firstTab.start("maria");

          assertTagged(started, "EnrollmentPending");
          expect((yield* firstTab.advance(started.review))._tag).toBe(
            "Offline",
          );
          expect(auth.issued).toHaveLength(1);

          const committed = yield* tableRows;

          expect(committed.backups).toHaveLength(1);
          expect(committed.usernames).toHaveLength(1);
          expect(yield* browserKeyStore.readSealed()).toEqual(Option.none());

          const restorable = yield* restoreBackupPhrase(wallet, auth);

          expect(restorable.profile.username).toBe("maria");

          const savedRelease = Option.getOrThrow(yield* pending.read());

          assertTagged(savedRelease, "PendingRelease");

          const mismatchedRetry = yield* wallet.enroll(
            new BackupEnrollment({
              ...savedRelease.enrollment,
              username: Schema.decodeSync(Username)("pedro"),
            }),
            savedRelease.approval,
          );

          expect(mismatchedRetry._tag).toBe("ChallengeRefused");

          const impostor = new SoftwareAuthenticator(passkeyOrigin);

          const issued = yield* wallet.enrollmentChallenge(
            new WalletClaim({
              username: savedRelease.enrollment.username,
              address: savedRelease.enrollment.address,
            }),
          );

          assertTagged(issued, "ChallengeIssued");

          const impostorRegistration = Option.getOrThrow(
            yield* impostor.registration.register({
              challenge: issued.challenge,
              username: savedRelease.enrollment.username,
            }),
          );

          expect(
            yield* wallet.enroll(
              new BackupEnrollment({
                ...savedRelease.enrollment,
                registration: impostorRegistration,
              }),
              savedRelease.approval,
            ),
          ).toEqual(new ChallengeRefused());
          expect(
            (yield* tableRows).backups.map((row) => row.credentialId),
          ).toEqual(committed.backups.map((row) => row.credentialId));

          dropCommittedResponse = false;

          const reloadedTab = makeEnrollmentEffects(
            enrollmentPartsFor(wallet, auth, pending),
          );

          expect(yield* reloadedTab.pending()).toEqual(
            Option.some(
              new EnrollmentPending({
                stage: "release",
                username: Schema.decodeSync(Username)("maria"),
              }),
            ),
          );

          const completed = yield* reloadedTab.advance();

          assertTagged(completed, "WalletEnrolled");
          expect(completed.profile.address).toBe(committed.backups[0]?.address);
          expect(auth.issued).toHaveLength(1);
          expect(yield* reloadedTab.pending()).toEqual(Option.none());

          const persisted = Option.getOrThrow(
            yield* browserKeyStore.readSealed(),
          );

          expect(persisted.credential.id).toBe(auth.registered[0]?.id);
        }),
    );

    it.effect(
      "signs its opening again after a reload when the network rejected it, the commit's answer and session were lost and the replacement draft expired",
      () =>
        Effect.gen(function* () {
          yield* Effect.promise(clearDatabase);

          const wallet = settlingOpenings(yield* Wallet);
          let dropCommittedResponse = true;
          const stored = memoryPendingStorage();
          const auth = new SoftwareAuthenticator(passkeyOrigin);

          const tab = makeEnrollmentEffects(
            enrollmentPartsFor(
              {
                ...wallet,
                enroll: (enrollment, approval) =>
                  wallet
                    .enroll(enrollment, approval)
                    .pipe(
                      Effect.andThen((step) =>
                        dropCommittedResponse
                          ? Effect.fail(new Offline())
                          : Effect.succeed(step),
                      ),
                    ),
              },
              auth,
              stored,
            ),
          );

          const started = yield* tab.start("maria");

          assertTagged(started, "EnrollmentPending");
          expect(yield* tab.advance(started.review)).toEqual(new Offline());
          dropCommittedResponse = false;

          const [lost] = world.submitted;

          world.evidence.set(
            Option.getOrThrow(Option.fromNullishOr(lost)).hash,
            new Rejected({ code: "txFailed" }),
          );
          world.accounts.clear();

          assertTagged(yield* tab.advance(), "DraftRejected");

          const resigned = Option.getOrThrow(yield* stored.read());

          yield* expireAttempt(resigned.candidate.address);
          yield* stored.write(withoutReview(resigned));

          const reloaded = makeEnrollmentEffects(
            enrollmentPartsFor(wallet, auth, stored),
          );

          const renewed = Option.getOrThrow(yield* reloaded.pending());

          assertTagged(
            yield* reloaded.advance(renewed.review),
            "WalletEnrolled",
          );
        }),
    );
  },
);
