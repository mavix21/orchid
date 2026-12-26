import { expect, layer } from "@effect/vitest";
import { Account, Keypair } from "@stellar/stellar-sdk";
import { Database } from "@workspace/db";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { passkeyChallenges } from "../src/server/tables.server";
import { Wallet } from "../src/server/Wallet.server";
import { leaseChannel } from "../src/stellar/channel-pool.server";
import {
  Approval,
  BackupEnrollment,
  ChallengeRefused,
  HumanCheckRefused,
  PasskeyChallenge,
  SealedPhrase,
} from "../src/contract";
import { SoftwareAuthenticator } from "./software-authenticator";
import { assertTagged } from "./tagged";
import {
  claimFor,
  create,
  findWallet,
  ledgerDown,
  opening,
  overviewOf,
  passkeyOrigin,
  signedIn,
  unverifiedOpening,
  useDisposableDatabase,
  walletTestLayer,
  walletWithChain,
  world,
} from "./stellar-harness";

useDisposableDatabase();

const leasedAddress = (leased: Option.Option<Account>) =>
  Option.map(leased, (channel) => channel.accountId());

const inTwoMinutes = () => new Date(Date.now() + 120_000);

layer(walletTestLayer, { excludeTestServices: true, concurrent: false })(
  (it) => {
    it.effect(
      "hands each channel to one draft at a time until the pool is exhausted",
      () =>
        Effect.gen(function* () {
          const pool = [Keypair.random(), Keypair.random()].map(
            (key) => new Account(key.publicKey(), "100"),
          );

          const leased = yield* Effect.all(
            [1, 2, 3].map(() => leaseChannel(pool, inTwoMinutes())),
            { concurrency: "unbounded" },
          );

          expect(
            new Set(leased.map(leasedAddress).map(Option.getOrNull)),
          ).toEqual(
            new Set([...pool.map((channel) => channel.accountId()), null]),
          );
        }),
    );

    it.effect(
      "refused openings leave every channel to a verified applicant and a returning holder",
      () =>
        Effect.gen(function* () {
          const db = yield* Database;

          const pool = [Keypair.random(), Keypair.random()].map(
            (key) => new Account(key.publicKey(), "100"),
          );

          const leasingWallet = walletWithChain((chain) => ({
            draftOpening: (address) =>
              leaseChannel(pool, inTwoMinutes()).pipe(
                Effect.provideService(Database, db),
                Effect.flatMap(
                  Option.match({
                    onNone: ledgerDown,
                    onSome: () => chain.draftOpening(address),
                  }),
                ),
              ),
          }));

          const returning = Keypair.random();
          const gone = yield* create(returning, "maria");

          world.accounts.delete(gone.address);
          assertTagged(yield* overviewOf(gone.address), "NeedsReopening");

          const uninvited = claimFor(Keypair.random(), "pedro");

          const forged = new SoftwareAuthenticator(passkeyOrigin).enrollWithPrf(
            Schema.decodeSync(PasskeyChallenge)("A".repeat(43)),
            new Uint8Array(32),
          );

          const forgedEnrollment = new BackupEnrollment({
            ...uninvited,
            registration: forged.registration,
            sealed: new SealedPhrase({
              iv: new Uint8Array(12),
              ciphertext: new Uint8Array(32),
            }),
          });

          const approval = new Approval({ signature: new Uint8Array(64) });

          yield* Effect.gen(function* () {
            for (const _ of [...pool, "one more"]) {
              expect(yield* unverifiedOpening(uninvited)).toEqual(
                new HumanCheckRefused(),
              );
              expect(
                yield* Wallet.use((wallet) =>
                  wallet.enroll(forgedEnrollment, approval),
                ),
              ).toEqual(new ChallengeRefused());
              assertTagged(
                yield* Effect.flip(unverifiedOpening(gone)),
                "SessionRequired",
              );
            }

            expect(Option.isNone(yield* findWallet(uninvited.address))).toBe(
              true,
            );
            assertTagged(
              yield* opening(claimFor(Keypair.random(), "rosa")),
              "OpeningDraft",
            );

            yield* db.delete(passkeyChallenges);
            assertTagged(
              yield* signedIn(gone.address, unverifiedOpening(gone)),
              "OpeningDraft",
            );
          }).pipe(Effect.provide(leasingWallet));
        }),
    );

    it.effect.each([
      {
        name: "its draft expired unsubmitted",
        leasedUntil: new Date(Date.now() - 1000),
        sequenceAfter: "100",
      },
      {
        name: "the ledger consumed its sequence",
        leasedUntil: inTwoMinutes(),
        sequenceAfter: "101",
      },
    ])(
      "hands a leased channel to the next draft once $name",
      ({ leasedUntil, sequenceAfter }) =>
        Effect.gen(function* () {
          const address = Keypair.random().publicKey();

          yield* leaseChannel([new Account(address, "100")], leasedUntil);

          const next = yield* leaseChannel(
            [new Account(address, sequenceAfter)],
            inTwoMinutes(),
          );

          expect(leasedAddress(next)).toEqual(Option.some(address));
        }),
    );
  },
);
