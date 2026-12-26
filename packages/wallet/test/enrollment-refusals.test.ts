import "fake-indexeddb/auto";
import { expect, layer } from "@effect/vitest";
import { Database } from "@workspace/db";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ChallengeRefused,
  Offline,
  Username,
  UsernameTaken,
  type WalletPort,
} from "../src/contract";
import { browserKeyStore } from "../src/device/browser-key-store";
import { passkeyChallenges } from "../src/server/tables.server";
import { Wallet } from "../src/server/Wallet.server";
import { clearDatabase } from "./sealed-wallet-fixtures";
import { settlingOpenings } from "./settling-openings";
import { SoftwareAuthenticator } from "./software-authenticator";
import { assertTagged } from "./tagged";

import { makeEnrollmentEffects } from "../src/device/enrollment";
import type { EnrollmentEffects } from "../src/device/enrollment-records";
import { memoryPendingStorage } from "../src/device/enrollment-state";
import {
  enrollmentPartsFor,
  tableRows,
  withTamperedEnvelope,
} from "./enrollment-fixtures";
import {
  passkeyOrigin,
  useDisposableDatabase,
  walletTestLayer,
  world,
} from "./stellar-harness";

const expireChallenges = Database.use((db) =>
  db.update(passkeyChallenges).set({ expiresAt: new Date(Date.now() - 1000) }),
);

useDisposableDatabase();

layer(walletTestLayer, { excludeTestServices: true, concurrent: false })(
  (it) => {
    it.effect("refuses a taken name before any passkey is created", () =>
      Effect.gen(function* () {
        yield* Effect.promise(clearDatabase);

        const wallet = settlingOpenings(yield* Wallet);

        const owner = makeEnrollmentEffects(
          enrollmentPartsFor(wallet, new SoftwareAuthenticator(passkeyOrigin)),
        );

        const started = yield* owner.start("maria");

        assertTagged(started, "EnrollmentPending");
        assertTagged(yield* owner.advance(started.review), "WalletEnrolled");
        yield* Effect.promise(clearDatabase);

        const latecomer = new SoftwareAuthenticator(passkeyOrigin);

        world.humanCheckRefused = true;
        expect(
          yield* makeEnrollmentEffects(
            enrollmentPartsFor(wallet, latecomer),
          ).start("maria"),
        ).toEqual(
          new UsernameTaken({
            username: Schema.decodeSync(Username)("maria"),
          }),
        );
        expect(latecomer.registered).toHaveLength(0);
      }),
    );

    it.effect(
      "returns to choosing a name with nothing stored when another device binds it first",
      () =>
        Effect.gen(function* () {
          yield* Effect.promise(clearDatabase);

          const wallet = settlingOpenings(yield* Wallet);

          const loser = makeEnrollmentEffects(
            enrollmentPartsFor(
              wallet,
              new SoftwareAuthenticator(passkeyOrigin),
              memoryPendingStorage(),
            ),
          );

          const loserStarted = yield* loser.start("maria");

          assertTagged(loserStarted, "EnrollmentPending");

          const winner = makeEnrollmentEffects(
            enrollmentPartsFor(
              wallet,
              new SoftwareAuthenticator(passkeyOrigin),
            ),
          );

          const winnerStarted = yield* winner.start("maria");

          assertTagged(winnerStarted, "EnrollmentPending");
          assertTagged(
            yield* winner.advance(winnerStarted.review),
            "WalletEnrolled",
          );

          const winnerRows = yield* tableRows;

          yield* Effect.promise(clearDatabase);

          expect(yield* loser.advance(loserStarted.review)).toEqual(
            new UsernameTaken({
              username: Schema.decodeSync(Username)("maria"),
            }),
          );
          expect(yield* loser.pending()).toEqual(Option.none());
          expect(yield* browserKeyStore.readSealed()).toEqual(Option.none());
          expect((yield* tableRows).backups).toEqual(winnerRows.backups);
          expect((yield* tableRows).usernames).toEqual(winnerRows.usernames);
        }),
    );

    it.effect(
      "discards an unsigned enrollment so another name can be chosen, but never a signed one",
      () =>
        Effect.gen(function* () {
          yield* Effect.promise(clearDatabase);

          const wallet = settlingOpenings(yield* Wallet);

          const offlineCommit: WalletPort = {
            ...wallet,
            enroll: () => Effect.fail(new Offline()),
          };

          const tab = makeEnrollmentEffects(
            enrollmentPartsFor(
              offlineCommit,
              new SoftwareAuthenticator(passkeyOrigin),
              memoryPendingStorage(),
            ),
          );

          assertTagged(yield* tab.start("maria"), "EnrollmentPending");
          expect(yield* tab.discard()).toBe(true);
          expect(yield* tab.pending()).toEqual(Option.none());

          const renamed = yield* tab.start("pedro");

          assertTagged(renamed, "EnrollmentPending");
          expect(renamed.username).toBe("pedro");
          expect(yield* tab.advance(renamed.review)).toEqual(new Offline());
          expect(yield* tab.discard()).toBe(false);
          expect(Option.getOrThrow(yield* tab.pending()).stage).toBe("release");
        }),
    );

    it.effect(
      "returns to choosing a name when the human check lapses before the opening is drafted",
      () =>
        Effect.gen(function* () {
          yield* Effect.promise(clearDatabase);

          const wallet = settlingOpenings(yield* Wallet);
          let offline = true;

          const enrollment = makeEnrollmentEffects(
            enrollmentPartsFor(
              {
                ...wallet,
                open: (claim, approval) =>
                  offline
                    ? Effect.fail(new Offline())
                    : wallet.open(claim, approval),
              },
              new SoftwareAuthenticator(passkeyOrigin),
            ),
          );

          expect(yield* enrollment.start("maria")).toEqual(new Offline());
          offline = false;
          yield* expireChallenges;
          expect(yield* enrollment.advance()).toEqual(new ChallengeRefused());
          expect(yield* enrollment.pending()).toEqual(Option.none());
          expect((yield* tableRows).wallets).toEqual([]);
        }),
    );

    const refusalCases: ReadonlyArray<
      readonly [
        string,
        (wallet: WalletPort) => {
          readonly expectedTag: string;
          readonly enrollment: EnrollmentEffects;
          readonly beforeAdvance?: typeof expireChallenges;
        },
      ]
    > = [
      [
        "the authenticator returns no PRF on the activation get",
        (wallet) => {
          const auth = new SoftwareAuthenticator(passkeyOrigin);

          auth.prf = false;

          return {
            expectedTag: "BackupUnsupported",
            enrollment: makeEnrollmentEffects(enrollmentPartsFor(wallet, auth)),
          };
        },
      ],
      [
        "the registration comes from an unlisted origin",
        (wallet) => {
          const unlisted = {
            origin: "https://example.com",
            rpId: "example.com",
          };

          return {
            expectedTag: "RegistrationRefused",
            enrollment: makeEnrollmentEffects(
              enrollmentPartsFor(
                wallet,
                new SoftwareAuthenticator(unlisted.origin),
                undefined,
                unlisted,
              ),
            ),
          };
        },
      ],
      [
        "the enrollment challenge expires before the commit",
        (wallet) => ({
          expectedTag: "ChallengeRefused",
          enrollment: makeEnrollmentEffects(
            enrollmentPartsFor(
              wallet,
              new SoftwareAuthenticator(passkeyOrigin),
            ),
          ),
          beforeAdvance: expireChallenges,
        }),
      ],
      [
        "the persisted candidate envelope is tampered before it is read back",
        (wallet) => {
          const stored = memoryPendingStorage();

          return {
            expectedTag: "CorruptEnvelope",
            enrollment: makeEnrollmentEffects(
              enrollmentPartsFor(
                wallet,
                new SoftwareAuthenticator(passkeyOrigin),
                {
                  ...stored,
                  read: () =>
                    Effect.map(stored.read(), Option.map(withTamperedEnvelope)),
                },
              ),
            ),
          };
        },
      ],
    ];

    it.effect.each(refusalCases)(
      "refuses activation without storing a local wallet, binding a username or releasing a signature when %s",
      ([, enrollmentCase]) =>
        Effect.gen(function* () {
          yield* Effect.promise(clearDatabase);

          const wallet = settlingOpenings(yield* Wallet);

          const { beforeAdvance, enrollment, expectedTag } =
            enrollmentCase(wallet);

          const started = yield* enrollment.start("maria");

          assertTagged(started, "EnrollmentPending");

          if (beforeAdvance !== undefined) yield* beforeAdvance;

          const outcome = yield* enrollment.advance(started.review);

          expect(outcome._tag).toBe(expectedTag);
          expect(yield* enrollment.pending()).toEqual(Option.none());
          expect(yield* browserKeyStore.readPublic()).toEqual(Option.none());
          expect(yield* browserKeyStore.readSealed()).toEqual(Option.none());
          expect((yield* tableRows).usernames).toEqual([]);
          expect((yield* tableRows).backups).toEqual([]);
          expect(world.submitted).toHaveLength(0);
        }),
    );
  },
);
