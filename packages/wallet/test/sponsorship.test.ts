import { expect, layer } from "@effect/vitest";
import { Database } from "@workspace/db";
import { sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import {
  CloseTrustline,
  OpenTrustline,
  PaymentLinkRecipient,
  ReceiveLink,
  SponsorshipUnavailable,
  TransferOrder,
  UsernameRecipient,
  type WalletClaim,
} from "../src/contract";
import { Directory } from "../src/server/Directory.server";
import {
  type SponsorshipBudget,
  SponsorshipLimits,
} from "../src/server/sponsorship-limits.server";
import { Wallet } from "../src/server/Wallet.server";
import {
  accountState,
  addressOf,
  approve,
  approveOpening,
  assetOrder,
  authorizeTransfer,
  claimBalance,
  claimFor,
  currentLedger,
  dbLayer,
  draftTransfer,
  euro,
  euroLine,
  expireAttempt,
  fundLinkFrom,
  fundedWallet,
  holdingsFor,
  manage,
  opening,
  orderFor,
  payUsername,
  payWithoutTrustline,
  receiveInto,
  selfOrder,
  send,
  settleHash,
  settleSubmitted,
  useDisposableDatabase,
  username,
  walletTestLayer,
  walletWith,
  world,
} from "./wallet-harness";
import { assertTagged } from "./tagged";
import { type TestKey, randomAddress, randomKey } from "./test-keys";

const reserves = (count: number) => BigInt(count) * 5_000_000n;

const within = (budget: Partial<SponsorshipBudget>) =>
  Effect.provide(
    Layer.fresh(walletWith()).pipe(
      Layer.provide(
        Layer.succeed(SponsorshipLimits, {
          newSponsorship: "open",
          daily: reserves(1_000),
          outstanding: reserves(1_000),
          redemptionFloor: 0n,
          ...budget,
        }),
      ),
    ),
  );

const draftedOpening = Effect.fn(function* (name: string) {
  const key = randomKey();
  const claim = claimFor(key, name);
  const wallet = yield* Wallet;

  assertTagged(yield* wallet.enrollmentChallenge(claim), "ChallengeIssued");

  const draft = yield* wallet.open(claim, Option.none());

  assertTagged(draft, "OpeningDraft");

  const approval = approveOpening(key, draft);

  return { claim, open: Wallet.use((w) => w.open(claim, approval)) };
});

const bound = (claim: WalletClaim) =>
  Directory.use((directory) => directory.bound(claim));

const newLink = (sender: TestKey) =>
  orderFor(sender, PaymentLinkRecipient.make({ value: randomAddress() }));

const holdingEuros = (key: TestKey) =>
  world.holdings.set(
    addressOf(key),
    holdingsFor(addressOf(key), { lines: [euroLine("500000000")] }),
  );

useDisposableDatabase();

layer(walletTestLayer, { excludeTestServices: true, concurrent: false })(
  (it) => {
    it.effect.each([
      { name: "reserves", capacity: { unlocked: reserves(3) } },
      { name: "fees", capacity: { feesUnlocked: 1_000n } },
    ])(
      "two sign-ups beyond the budgets race for the last opening's $name and bind only one username",
      ({ capacity }) =>
        Effect.gen(function* () {
          const funded = world.sponsor;
          world.sponsor = { ...funded, ...capacity };
          world.failSubmit = true;

          const drafted = [
            yield* draftedOpening("maria"),
            yield* draftedOpening("pedro"),
          ];

          const answers = yield* Effect.all(
            drafted.map(({ open }) => open),
            { concurrency: "unbounded" },
          );

          expect(answers.map(({ _tag }) => _tag).sort()).toEqual([
            "OpeningPending",
            "SponsorshipUnavailable",
          ]);

          const names = yield* Effect.forEach(drafted, ({ claim }) =>
            bound(claim),
          );

          expect(names).toEqual(
            answers.map(({ _tag }) => _tag === "OpeningPending"),
          );

          const newcomer = claimFor(randomKey(), "lucia");
          assertTagged(
            yield* Wallet.use((w) => w.enrollmentChallenge(newcomer)),
            "SponsorshipUnavailable",
          );

          world.sponsor = funded;
          world.failSubmit = false;
          const retried = yield* Effect.forEach(drafted, ({ open }) => open);

          expect(retried.map(({ _tag }) => _tag)).toEqual([
            "OpeningPending",
            "OpeningPending",
          ]);
        }).pipe(
          within({
            daily: 0n,
            outstanding: 0n,
            redemptionFloor: reserves(50_000),
          }),
        ),
    );

    it.effect(
      "operators see the budgets reached by an admitted sign-up including pending openings, without duplicate warnings for drafts or retries",
      () =>
        Effect.gen(function* () {
          const logs: Array<ReturnType<typeof Logger.formatStructured.log>> =
            [];

          const capture = Logger.map(Logger.formatStructured, (entry) =>
            logs.push(entry),
          );

          world.sponsor.unlocked = reserves(7);
          world.sponsor.outstanding = reserves(1);
          world.failSubmit = true;

          yield* Effect.gen(function* () {
            const maria = yield* draftedOpening("maria");

            assertTagged(yield* maria.open, "OpeningPending");

            const pedro = yield* draftedOpening("pedro");

            assertTagged(yield* pedro.open, "OpeningPending");
            assertTagged(yield* pedro.open, "OpeningPending");
          }).pipe(Effect.provide(Logger.layer([capture])));

          expect(logs.filter(({ level }) => level === "WARN")).toMatchObject([
            {
              message: [
                expect.any(String),
                {
                  limits: expect.arrayContaining([
                    "dailyLimit",
                    "outstandingCapacity",
                    "redemptionFloor",
                  ]),
                  dailyStroops: "30000000",
                  outstandingStroops: "35000000",
                  availableStroops: "5000000",
                },
              ],
            },
          ]);
        }).pipe(
          within({
            daily: reserves(6),
            outstanding: reserves(6),
            redemptionFloor: reserves(2),
          }),
        ),
    );

    it.effect(
      "a pause refuses new sign-ups, currencies, links and unclaimed payments, and keeps everything already promised working",
      () =>
        Effect.gen(function* () {
          const maria = yield* fundedWallet("maria");
          const pedro = yield* fundedWallet("pedro");
          const wallet = yield* Wallet;
          const link = yield* fundLinkFrom(wallet, maria);
          const { unclaimedFunds } = yield* payWithoutTrustline(maria, "pedro");
          const late = yield* draftedOpening("ana");

          const toPedro = new TransferOrder({
            ...orderFor(
              maria,
              UsernameRecipient.make({ value: username("pedro") }),
            ),
            asset: euro,
          });

          const rosa = yield* fundedWallet("rosa");
          const newcomer = claimFor(randomKey(), "lucia");
          const verified = claimFor(randomKey(), "elena");

          assertTagged(
            yield* wallet.enrollmentChallenge(verified),
            "ChallengeIssued",
          );

          world.accounts.delete(addressOf(rosa));
          yield* opening(claimFor(rosa, "rosa"));

          yield* Effect.gen(function* () {
            holdingEuros(maria);

            const refused = [
              yield* Wallet.use((w) => w.enrollmentChallenge(newcomer)),
              yield* Wallet.use((w) => w.open(verified, Option.none())),
              yield* late.open,
              yield* manage(
                assetOrder(pedro, OpenTrustline.make({ asset: euro })),
              ),
              yield* send(
                new TransferOrder({ ...newLink(maria), asset: euro }),
              ),
              yield* send(toPedro),
            ];

            expect(refused).toEqual(
              refused.map(() => new SponsorshipUnavailable()),
            );
            expect(yield* bound(late.claim)).toBe(false);

            const repair = yield* opening(claimFor(rosa, "rosa"));

            assertTagged(repair, "OpeningDraft");
            assertTagged(
              yield* opening(
                claimFor(rosa, "rosa"),
                approveOpening(rosa, repair),
              ),
              "OpeningPending",
            );

            const pausedWallet = yield* Wallet;

            world.holdings.delete(addressOf(maria));
            yield* payUsername(maria, "pedro");
            yield* receiveInto(pausedWallet, pedro, link);
            yield* claimBalance(pausedWallet, pedro, unclaimedFunds);
          }).pipe(within({ newSponsorship: "paused" }));
        }),
    );

    it.effect(
      "a sign-up blocks a new link for the day and still counts against the outstanding cap tomorrow",
      () =>
        Effect.gen(function* () {
          const maria = yield* fundedWallet("maria");
          const order = newLink(maria);
          const draft = yield* draftTransfer(order);
          const approved = send(order, approve(draft.request, maria));
          const pedro = yield* draftedOpening("pedro");

          world.failSubmit = true;

          assertTagged(yield* pedro.open, "OpeningPending");
          assertTagged(yield* approved, "SponsorshipUnavailable");

          yield* Database.use((db) =>
            db.execute(
              sql`update sponsorship_commitments set "admittedAt" = "admittedAt" - interval '1 day'`,
            ),
          ).pipe(Effect.provide(dbLayer));

          assertTagged(
            yield* approved.pipe(within({ outstanding: reserves(4) })),
            "SponsorshipUnavailable",
          );
          assertTagged(yield* approved, "Pending");
        }).pipe(
          within({
            daily: reserves(5),
            outstanding: reserves(5),
            redemptionFloor: reserves(10),
          }),
        ),
    );

    it.effect(
      "an opening that never reached the network keeps its place, so its holder can always open it",
      () =>
        Effect.gen(function* () {
          const beforeOpening = currentLedger();
          const key = randomKey();
          const maria = claimFor(key, "maria");
          const pedro = yield* draftedOpening("pedro");

          world.sponsor.unlocked = reserves(3);

          const first = yield* opening(maria);

          assertTagged(first, "OpeningDraft");
          world.failSubmit = true;

          const approval = approveOpening(key, first);

          yield* Effect.all(
            [opening(maria, approval), opening(maria, approval)],
            { concurrency: "unbounded" },
          );
          yield* expireAttempt(maria.address);
          assertTagged(yield* pedro.open, "SponsorshipUnavailable");

          const again = yield* opening(maria);

          assertTagged(again, "OpeningDraft");
          world.failSubmit = false;

          const reopening = opening(maria, approveOpening(key, again));

          world.sponsor.feesUnlocked = 0n;
          assertTagged(yield* reopening, "SponsorshipUnavailable");
          world.sponsor.feesUnlocked = 1_000n;
          assertTagged(yield* reopening, "OpeningPending");

          yield* settleSubmitted();
          assertTagged(yield* opening(maria), "Opened");

          world.sponsor.unlocked = reserves(6);

          world.laggingLedger = Option.some({
            ...beforeOpening,
            closedAt: DateTime.subtract(yield* DateTime.now, { hours: 2 }),
            sponsor: { ...world.sponsor, feesUnlocked: 2_999n },
          });
          assertTagged(yield* pedro.open, "SponsorshipUnavailable");
          world.laggingLedger = Option.none();
          assertTagged(yield* pedro.open, "OpeningPending");
        }),
    );

    it.effect(
      "a repair can exceed the cap without replacing the sign-up in the daily count or a lagging ledger",
      () =>
        Effect.gen(function* () {
          const beforeSigningUp = currentLedger();
          const maria = yield* fundedWallet("maria");

          const pedro = yield* fundedWallet("pedro");

          const claim = claimFor(maria, "maria");

          world.accounts.set(
            addressOf(maria),
            accountState({ balance: Option.none() }),
          );
          yield* opening(claim);

          const repair = yield* opening(claim);

          assertTagged(repair, "OpeningDraft");
          assertTagged(
            yield* opening(claim, approveOpening(maria, repair)).pipe(
              within({ outstanding: 0n }),
            ),
            "OpeningPending",
          );

          const order = newLink(pedro);
          const draft = yield* draftTransfer(order);
          const late = send(order, approve(draft.request, pedro));

          assertTagged(
            yield* late.pipe(within({ daily: reserves(7) })),
            "SponsorshipUnavailable",
          );
          world.laggingLedger = Option.some(beforeSigningUp);
          assertTagged(
            yield* late.pipe(within({ outstanding: reserves(8) })),
            "SponsorshipUnavailable",
          );
          world.laggingLedger = Option.none();
          assertTagged(
            yield* late.pipe(within({ daily: reserves(8) })),
            "Pending",
          );
        }),
    );

    it.effect(
      "signed payments and links that hold no commitment still use up the sponsor and the fee payer until the ledger shows them",
      () =>
        Effect.gen(function* () {
          const maria = yield* fundedWallet("maria");
          const pedro = yield* fundedWallet("pedro");
          const ana = yield* fundedWallet("ana");

          yield* authorizeTransfer(maria, newLink(maria), { failSubmit: true });
          yield* Database.use((db) =>
            db.execute(
              sql`delete from sponsorship_commitments where purpose like 'transfer:%'`,
            ),
          ).pipe(Effect.provide(dbLayer));

          assertTagged(
            yield* send(newLink(ana)).pipe(
              within({ outstanding: reserves(3) }),
            ),
            "SponsorshipUnavailable",
          );

          const { authorized } = yield* authorizeTransfer(
            pedro,
            selfOrder(pedro),
            { failSubmit: true },
          );

          const order = newLink(ana);
          const draft = yield* draftTransfer(order);
          const approved = send(order, approve(draft.request, ana));

          world.sponsor.feesUnlocked = 2_000n;
          assertTagged(yield* approved, "SponsorshipUnavailable");
          settleHash(authorized.sealed.hash);
          assertTagged(yield* approved, "Pending");
        }),
    );

    it.effect(
      "holders share the last of the fee payer even when no reserves are left, and the one refused can pay after it is funded",
      () =>
        Effect.gen(function* () {
          const maria = yield* fundedWallet("maria");
          const pedro = yield* fundedWallet("pedro");
          const order = selfOrder(maria);
          const payment = yield* draftTransfer(order);

          const closing = assetOrder(
            pedro,
            CloseTrustline.make({ asset: euro }),
          );

          world.holdings.set(
            addressOf(pedro),
            holdingsFor(addressOf(pedro), { lines: [euroLine("0")] }),
          );

          const closure = yield* manage(closing);

          assertTagged(closure, "AssetDraft");

          const pay = send(order, approve(payment.request, maria));
          const close = manage(closing, approve(closure.request, pedro));

          world.sponsor.unlocked = 0n;
          world.sponsor.feesUnlocked = 1_000n;

          const answers = yield* Effect.all([pay, close], {
            concurrency: "unbounded",
          });

          const refused = answers.filter(
            ({ _tag }) => _tag === "SponsorshipUnavailable",
          );

          expect(refused).toHaveLength(1);

          world.sponsor.feesUnlocked = 2_000n;
          assertTagged(yield* pay, "Pending");
          assertTagged(yield* close, "AssetPending");
        }),
    );

    it.effect(
      "a payment link holds its place once while it is sent and until the ledger frees its reserves",
      () =>
        Effect.gen(function* () {
          const maria = yield* fundedWallet("maria");
          const pedro = yield* fundedWallet("pedro");
          const first = newLink(maria);
          const draft = yield* draftTransfer(first);

          yield* Effect.gen(function* () {
            const approval = approve(draft.request, maria);

            assertTagged(yield* send(first, approval), "Pending");
            assertTagged(yield* send(first, approval), "Pending");
            assertTagged(yield* send(newLink(pedro)), "TransferDraft");
            assertTagged(
              yield* send(newLink(pedro)).pipe(
                within({ outstanding: reserves(3) }),
              ),
              "SponsorshipUnavailable",
            );

            yield* settleSubmitted();
            assertTagged(yield* send(first), "Settled");
            world.sponsor.outstanding = reserves(2);
            assertTagged(yield* send(newLink(pedro)), "TransferDraft");
            world.sponsor.outstanding = reserves(3);
            assertTagged(yield* send(newLink(pedro)), "SponsorshipUnavailable");
          }).pipe(within({ outstanding: reserves(4) }));
        }),
    );

    it.effect(
      "claims competing for the reserves under the redemption floor admit one, and the other fits only once the ledger frees them",
      () =>
        Effect.gen(function* () {
          const maria = yield* fundedWallet("maria");
          const pedro = yield* fundedWallet("pedro");
          const wallet = yield* Wallet;

          const claims = yield* Effect.forEach([maria, pedro], (claimer) =>
            Effect.gen(function* () {
              const link = yield* fundLinkFrom(wallet, maria);

              const order = assetOrder(
                claimer,
                ReceiveLink.make({
                  link: addressOf(link.link),
                  unclaimedFunds: link.unclaimedFunds,
                }),
              );

              const draft = yield* manage(order);

              assertTagged(draft, "AssetDraft");

              return manage(order, approve(draft.request, link.link));
            }),
          );

          yield* Effect.gen(function* () {
            world.sponsor.unlocked = reserves(7);
            assertTagged(yield* send(newLink(maria)), "SponsorshipUnavailable");

            const answers = yield* Effect.all(claims, {
              concurrency: "unbounded",
            });

            expect(answers.map(({ _tag }) => _tag).sort()).toEqual([
              "AssetPending",
              "SponsorshipUnavailable",
            ]);

            const refused = yield* Effect.fromOption(
              Option.fromNullishOr(
                claims[
                  answers.findIndex(
                    ({ _tag }) => _tag === "SponsorshipUnavailable",
                  )
                ],
              ),
            );

            const beforeSettlement = currentLedger();

            yield* settleSubmitted();
            world.laggingLedger = Option.some(beforeSettlement);
            assertTagged(yield* refused, "SponsorshipUnavailable");
            world.laggingLedger = Option.none();
            world.sponsor.unlocked = reserves(3);
            assertTagged(yield* refused, "SponsorshipUnavailable");
            world.sponsor.unlocked = reserves(7);
            assertTagged(yield* refused, "AssetPending");
          }).pipe(within({ redemptionFloor: reserves(100) }));
        }),
    );
  },
);
