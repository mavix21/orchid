import { createHash } from "node:crypto";
import { assert, expect, layer } from "@effect/vitest";
import { Account, Keypair } from "@stellar/stellar-sdk";
import { Database } from "@workspace/db";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Chain } from "../src/server/Chain.server";
import { passkeyChallenges } from "../src/server/tables.server";
import { Wallet } from "../src/server/Wallet.server";
import {
  type LeasePurpose,
  channelCount,
  channelKeypairs,
  leaseChannel,
} from "../src/stellar/channel-pool.server";
import { readEnvelope, signingPayload } from "../src/stellar/envelopes";
import { accountKey } from "../src/stellar/ledger-assets.server";
import {
  type AccountAddress,
  Approval,
  BackupEnrollment,
  ChallengeRefused,
  ExternalLinkOrder,
  HumanCheckRefused,
  PasskeyChallenge,
  PositiveAmount,
  ReceiveLink,
  SealedPhrase,
  type SigningRequest,
  UnclaimedFundsId,
  baseAsset,
} from "../src/contract";
import {
  accountEntryXdr,
  chainWithHttp,
  feeStatsReply,
  httpClientAnswering,
  jsonResponse,
  operatingEntries,
  requestedLedgerKeys,
  rpcAnswering,
  rpcMethod,
  rpcOk,
} from "./rpc-answering";
import { address, decodeFeeBump, decodeTx, holder } from "./sealing-fixtures";
import { SoftwareAuthenticator } from "./software-authenticator";
import { channelRoot, rotatedSigners } from "./stellar-settings";
import { assertTagged } from "./tagged";
import { randomAddress } from "./test-keys";
import {
  addressOf,
  assetOrder,
  assetOrderId,
  claimFor,
  create,
  findWallet,
  fundHolder,
  fundLink,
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

const channelKeys = channelKeypairs(channelRoot);

const legacyKeys = Array.from({ length: 8 }, (_, index) =>
  Keypair.fromRawEd25519Seed(
    createHash("sha256")
      .update(rotatedSigners.feePayer.rawSecretKey())
      .update(`orchid channel ${index}`)
      .digest(),
  ),
);

const channelLedger = rpcAnswering((keys) =>
  rpcOk({
    entries: channelKeys
      .filter((key) =>
        keys.includes(accountKey(addressOf(key)).toXdr("base64")),
      )
      .map((key) => ({ xdr: accountEntryXdr(key, 100n) })),
    latestLedger: 100,
  }),
);

const transitionLedger = (legacySequence: () => bigint) =>
  httpClientAnswering((req) =>
    Effect.sync(() => {
      if (rpcMethod(req) === "getFeeStats")
        return jsonResponse(feeStatsReply("100"));

      const requested = requestedLedgerKeys(req);

      const channels = [
        ...channelKeys.map((key) => ({ key, sequence: 100n })),
        ...legacyKeys.map((key) => ({ key, sequence: legacySequence() })),
      ].filter(({ key }) =>
        requested.includes(accountKey(addressOf(key)).toXdr("base64")),
      );

      return jsonResponse(
        rpcOk({
          entries: [
            ...operatingEntries,
            ...channels.map(({ key, sequence }) => ({
              xdr: accountEntryXdr(key, sequence),
            })),
          ],
          latestLedger: 100,
        }),
      );
    }),
  );

const receiveFacts = (request: SigningRequest) => {
  const facts = Option.getOrThrow(readEnvelope(request.envelope));

  assertTagged(facts, "LinkReceiveFacts");

  return facts;
};

const someOpening = (): LeasePurpose =>
  `opening:${addressOf(Keypair.random())}`;

const inTwoMinutes = () => new Date(Date.now() + 120_000);

const retriedAtOnce = (pool: ReadonlyArray<Account>, leasedFor: LeasePurpose) =>
  Effect.all(
    [1, 2, 3].map(() => leaseChannel(pool, leasedFor, inTwoMinutes())),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map(
      (leased) =>
        new Set(
          leased.map((lease) => Option.getOrThrow(lease).channel.accountId()),
        ),
    ),
  );

layer(walletTestLayer, { excludeTestServices: true, concurrent: false })(
  (it) => {
    it.effect(
      "holds one channel per opening and one per link however often each is retried at once, until the pool is exhausted",
      () =>
        Effect.gen(function* () {
          const pool = [Keypair.random(), Keypair.random()].map(
            (key) => new Account(key.publicKey(), "100"),
          );

          const address = addressOf(Keypair.random());

          const [opened, received] = yield* Effect.all(
            [
              retriedAtOnce(pool, `opening:${address}`),
              retriedAtOnce(pool, `link:${address}`),
            ],
            { concurrency: "unbounded" },
          );

          expect(opened.size).toBe(1);
          expect(received.size).toBe(1);
          expect(new Set([...opened, ...received])).toEqual(
            new Set(pool.map((channel) => channel.accountId())),
          );
          expect(
            yield* leaseChannel(pool, someOpening(), inTwoMinutes()),
          ).toEqual(Option.none());
        }),
    );

    it.effect(
      "a payment link sign-up keeps its opening and link leases while rival claims share the link's channel, each with its own draft",
      () =>
        Effect.gen(function* () {
          const { link, unclaimedFunds } = yield* fundLink("linkfunder");
          const { draftOpening, draftLinkReceive } = yield* Chain;

          for (const key of channelKeys) fundHolder(key, { sequence: "100" });

          yield* Effect.gen(function* () {
            const wallet = yield* Wallet;
            const recipient = Keypair.random();
            const claim = claimFor(recipient, "linkreceiver");

            const openings = yield* Effect.all(
              Array.from({ length: 3 }, () => opening(claim)),
              { concurrency: "unbounded" },
            );

            const [opened] = openings;

            assertTagged(opened, "OpeningDraft");
            expect(openings).toEqual([opened, opened, opened]);

            const payees = Array.from({ length: channelCount }, () =>
              Keypair.random(),
            );

            for (const payee of payees) fundHolder(payee);

            const rivals = [...payees, ...payees].map(
              (payee) =>
                new ExternalLinkOrder({
                  id: assetOrderId(),
                  link: addressOf(link),
                  unclaimedFunds,
                  destination: addressOf(payee),
                }),
            );

            const claimed = Effect.forEach(
              rivals,
              (order) =>
                wallet.claimPaymentLink(order, Option.none()).pipe(
                  Effect.map((step) => {
                    assertTagged(step, "ExternalLinkDraft");

                    return step.request;
                  }),
                ),
              { concurrency: "unbounded" },
            );

            const drafts = yield* claimed;

            expect(yield* claimed).toEqual(drafts);

            expect(new Set(drafts.map(({ envelope }) => envelope)).size).toBe(
              rivals.length,
            );

            const received = yield* wallet.manage(
              assetOrder(
                recipient,
                ReceiveLink.make({ link: addressOf(link), unclaimedFunds }),
              ),
              Option.none(),
            );

            assertTagged(received, "AssetDraft");

            const receives = [...drafts, received.request].map(receiveFacts);

            expect(receives.map(({ destination }) => destination)).toEqual([
              ...rivals.map(({ destination }) => destination),
              claim.address,
            ]);

            const channels = new Set(receives.map(({ channel }) => channel));

            expect(channels.size).toBe(1);

            const facts = Option.getOrThrow(
              readEnvelope(opened.request.envelope),
            );

            assertTagged(facts, "OpeningFacts");
            expect(channels).not.toContain(facts.channel);

            const others = yield* Effect.forEach(
              Array.from({ length: channelCount - 1 }, (_, index) =>
                claimFor(Keypair.random(), `applicant${index}`),
              ),
              (applicant) =>
                opening(applicant).pipe(
                  Effect.map((step) => step._tag),
                  Effect.catchTag("LedgerUnreachable", (refused) =>
                    Effect.succeed(refused._tag),
                  ),
                ),
            );

            expect(others).toEqual([
              ...Array.from({ length: channelCount - 2 }, () => "OpeningDraft"),
              "LedgerUnreachable",
            ]);
          }).pipe(
            Effect.provide(
              walletWithChain(() => ({ draftOpening, draftLinkReceive })),
            ),
          );
        }).pipe(Effect.provide(Layer.fresh(chainWithHttp(channelLedger)))),
    );

    it.effect(
      "live legacy leases keep their channel until the ledger consumes them, then stay on the new pool with all other work even behind a lagging ledger",
      () => {
        let legacySequence = 100n;

        return Effect.gen(function* () {
          const chain = yield* Chain;
          const [openingKey, receiveKey] = legacyKeys;
          const newPool = channelKeys.map(addressOf);

          assert(openingKey && receiveKey);

          yield* leaseChannel(
            [new Account(openingKey.publicKey(), "100")],
            `opening:${address}`,
            inTwoMinutes(),
          );
          yield* leaseChannel(
            [new Account(receiveKey.publicKey(), "100")],
            `link:${address}`,
            inTwoMinutes(),
          );

          const draftsFor = (applicant: AccountAddress) =>
            Effect.all([
              Effect.map(
                chain.draftOpening(applicant),
                ({ request }) => request,
              ),
              chain.draftLinkReceive({
                link: applicant,
                destination: randomAddress(),
                unclaimedFunds: Schema.decodeSync(UnclaimedFundsId)(
                  `00000000${"ab".repeat(32)}`,
                ),
                asset: baseAsset,
                amount: Schema.decodeSync(PositiveAmount)("1"),
                createsLinkAccount: true,
              }),
            ]);

          const outstanding = yield* draftsFor(address);

          const sealed = yield* Effect.forEach(outstanding, (request) =>
            chain.seal(
              request,
              new Approval({
                signature: holder.sign(signingPayload(request.envelope)),
              }),
              address,
            ),
          );

          expect(
            sealed.map(({ envelope }) => {
              const { innerTransaction } = decodeFeeBump(envelope);

              return {
                source: innerTransaction.source,
                sequence: innerTransaction.sequence,
                signedBy: legacyKeys
                  .filter((key) =>
                    innerTransaction.signatures.some((signature) =>
                      key.verify(
                        innerTransaction.hash(),
                        signature.signature.toBytes(),
                      ),
                    ),
                  )
                  .map((key) => key.publicKey()),
              };
            }),
          ).toEqual(
            [openingKey, receiveKey].map((key) => ({
              source: key.publicKey(),
              sequence: "101",
              signedBy: [key.publicKey()],
            })),
          );

          const channelsFor = (applicant: AccountAddress) =>
            Effect.map(draftsFor(applicant), (requests) =>
              requests.map(({ envelope }) => decodeTx(envelope).source),
            );

          expect(newPool).toEqual(
            expect.arrayContaining(yield* channelsFor(randomAddress())),
          );

          legacySequence = 101n;

          const moved = yield* channelsFor(address);

          legacySequence = 100n;

          expect(newPool).toEqual(expect.arrayContaining(moved));
          expect(yield* channelsFor(address)).toEqual(moved);
        }).pipe(
          Effect.provide(
            Layer.fresh(chainWithHttp(transitionLedger(() => legacySequence))),
          ),
        );
      },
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
              leaseChannel(pool, `opening:${address}`, inTwoMinutes()).pipe(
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
      {
        name: "it expired and a testnet reset lowered its sequence",
        leasedUntil: new Date(Date.now() - 1000),
        sequenceAfter: "7",
      },
    ])(
      "hands a leased channel to the next draft once $name",
      ({ leasedUntil, sequenceAfter }) =>
        Effect.gen(function* () {
          const address = Keypair.random().publicKey();

          yield* leaseChannel(
            [new Account(address, "100")],
            someOpening(),
            leasedUntil,
          );

          const nextUntil = inTwoMinutes();

          const next = yield* leaseChannel(
            [new Account(address, sequenceAfter)],
            someOpening(),
            nextUntil,
          );

          expect(next).toEqual(
            Option.some({
              channel: new Account(address, sequenceAfter),
              leasedUntil: nextUntil,
              drafts: 1,
            }),
          );
        }),
    );

    it.effect(
      "a retry keeps the leased sequence and expiry behind a lagging ledger, counts its drafts again once the expiry moves on, and takes the next sequence once it is consumed",
      () =>
        Effect.gen(function* () {
          const address = Keypair.random().publicKey();
          const held = someOpening();
          const leasedUntil = inTwoMinutes();
          const later = new Date(leasedUntil.getTime() + 1000);

          const leasedAt = (sequence: string, until: Date) =>
            leaseChannel([new Account(address, sequence)], held, until);

          yield* leasedAt("100", leasedUntil);

          expect(yield* leasedAt("99", new Date(Date.now() - 1000))).toEqual(
            Option.some({
              channel: new Account(address, "100"),
              leasedUntil,
              drafts: 2,
            }),
          );
          expect(
            yield* leaseChannel(
              [new Account(address, "100")],
              someOpening(),
              later,
            ),
          ).toEqual(Option.none());
          expect(yield* leasedAt("100", later)).toEqual(
            Option.some({
              channel: new Account(address, "100"),
              leasedUntil: later,
              drafts: 1,
            }),
          );
          expect(yield* leasedAt("101", later)).toEqual(
            Option.some({
              channel: new Account(address, "101"),
              leasedUntil: later,
              drafts: 2,
            }),
          );
        }),
    );
  },
);
