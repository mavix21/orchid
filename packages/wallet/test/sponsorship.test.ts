import { expect, layer } from "@effect/vitest";
import { Database } from "@workspace/db";
import { sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import {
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
  const draft = yield* opening(claim);

  assertTagged(draft, "OpeningDraft");

  return { claim, open: opening(claim, approveOpening(key, draft)) };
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
      { name: "daily limit", budget: { daily: reserves(3) } },
      { name: "outstanding limit", budget: { outstanding: reserves(3) } },
      {
        name: "redemption floor",
        budget: { outstanding: reserves(13), redemptionFloor: reserves(10) },
      },
    ])(
      "two sign-ups racing for the last place under the $name bind one username, and the other can still sign up",
      ({ budget }) =>
        Effect.gen(function* () {
          const drafted = [
            yield* draftedOpening("maria"),
            yield* draftedOpening("pedro"),
          ];

          const answers = yield* Effect.all(
            drafted.map(({ open }) => open),
            { concurrency: "unbounded" },
          ).pipe(within(budget));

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

          const retried = yield* Effect.forEach(drafted, ({ open }) => open);

          expect(retried.map(({ _tag }) => _tag)).toEqual([
            "OpeningPending",
            "OpeningPending",
          ]);
        }),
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

          world.accounts.delete(addressOf(rosa));
          yield* opening(claimFor(rosa, "rosa"));

          yield* Effect.gen(function* () {
            holdingEuros(maria);

            const refused = [
              yield* Wallet.use((w) => w.enrollmentChallenge(newcomer)),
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
      "a new day admits more sponsorship without forgetting what is still promised",
      () =>
        Effect.gen(function* () {
          const [maria, pedro, ana] = [
            yield* draftedOpening("maria"),
            yield* draftedOpening("pedro"),
            yield* draftedOpening("ana"),
          ];

          world.failSubmit = true;

          yield* Effect.gen(function* () {
            assertTagged(yield* maria.open, "OpeningPending");
            assertTagged(yield* pedro.open, "SponsorshipUnavailable");

            yield* Database.use((db) =>
              db.execute(
                sql`update sponsorship_commitments set "admittedAt" = "admittedAt" - interval '1 day'`,
              ),
            ).pipe(Effect.provide(dbLayer));

            assertTagged(yield* pedro.open, "OpeningPending");
          }).pipe(within({ daily: reserves(3), outstanding: reserves(6) }));

          assertTagged(
            yield* ana.open.pipe(within({ outstanding: reserves(6) })),
            "SponsorshipUnavailable",
          );
        }),
    );

    it.effect(
      "an opening that never reached the network keeps its place, so its holder can always open it",
      () =>
        Effect.gen(function* () {
          const beforeOpening = currentLedger();
          const key = randomKey();
          const maria = claimFor(key, "maria");
          const pedro = yield* draftedOpening("pedro");

          yield* Effect.gen(function* () {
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

            const late = pedro.open.pipe(within({}));

            world.laggingLedger = Option.some({
              ...beforeOpening,
              closedAt: DateTime.subtract(yield* DateTime.now, { hours: 2 }),
              sponsor: { ...world.sponsor, feesUnlocked: 2_999n },
            });
            assertTagged(yield* late, "SponsorshipUnavailable");
            world.laggingLedger = Option.none();
            assertTagged(yield* late, "OpeningPending");
          }).pipe(within({ outstanding: reserves(3) }));
        }),
    );

    it.effect(
      "a repair adds to the sign-up it follows, both in the daily count and for an approval that read an older ledger",
      () =>
        Effect.gen(function* () {
          const beforeSigningUp = currentLedger();
          const maria = yield* fundedWallet("maria");

          yield* fundedWallet("pedro");

          const claim = claimFor(maria, "maria");

          world.accounts.set(
            addressOf(maria),
            accountState({ balance: Option.none() }),
          );
          yield* opening(claim);

          const repair = yield* opening(claim);

          assertTagged(repair, "OpeningDraft");
          assertTagged(
            yield* opening(claim, approveOpening(maria, repair)),
            "OpeningPending",
          );

          const late = yield* draftedOpening("ana");

          assertTagged(
            yield* late.open.pipe(within({ daily: reserves(8) })),
            "SponsorshipUnavailable",
          );
          world.laggingLedger = Option.some(beforeSigningUp);
          assertTagged(
            yield* late.open.pipe(within({ outstanding: reserves(9) })),
            "SponsorshipUnavailable",
          );
          world.laggingLedger = Option.none();
          assertTagged(
            yield* late.open.pipe(within({ daily: reserves(9) })),
            "OpeningPending",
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
      "a link receive may use the redemption floor but never more than the sponsor has",
      () =>
        Effect.gen(function* () {
          const maria = yield* fundedWallet("maria");
          const pedro = yield* fundedWallet("pedro");
          const link = yield* fundLinkFrom(yield* Wallet, maria);

          const order = assetOrder(
            pedro,
            ReceiveLink.make({
              link: addressOf(link.link),
              unclaimedFunds: link.unclaimedFunds,
            }),
          );

          const draft = yield* manage(order);

          assertTagged(draft, "AssetDraft");

          const receive = manage(order, approve(draft.request, link.link));

          yield* Effect.gen(function* () {
            world.sponsor.unlocked = reserves(4);
            assertTagged(yield* send(newLink(maria)), "SponsorshipUnavailable");
            world.sponsor.unlocked = reserves(3);
            assertTagged(yield* receive, "SponsorshipUnavailable");
            world.sponsor.unlocked = reserves(4);
            assertTagged(yield* receive, "AssetPending");
          }).pipe(within({ redemptionFloor: reserves(100) }));
        }),
    );
  },
);
