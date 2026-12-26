import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import {
  type AccountAddress,
  type Approval,
  type UnclaimedFundsGone,
  type UnclaimedFundsId,
  ExternalLinkDraft,
  type ExternalLinkFailed,
  type ExternalLinkOrder,
  type ExternalLinkPending,
  type ExternalLinkSettled,
  type ExternalLinkStep,
  ExternalRecipient,
  InvalidAddress,
  LinkUnclaimable,
  NotClaimable,
  PaymentLinkChecking,
  type PayoutTerms,
  RecipientCannotReceive,
  type SigningRequest,
} from "../contract";
import {
  type AssetAuthorized,
  AssetOrders,
  type StoredAssetOrder,
  type StoredOrder,
  toStoredExternalOrder,
} from "./AssetOrders.server";
import {
  Chain,
  type ChainUnreachable,
  DraftPurpose,
  type LinkReceive,
  ifApproved,
} from "./Chain.server";
import type { ReconciledStep } from "./asset-order-records.server";
import { StoreFailure } from "./Directory.server";
import { memoRefusal } from "./memo-refusal.server";
import { type FundedLink, Transfers } from "./Transfers.server";
import { orSignedMeanwhile, sameStoredOrder } from "./overtaken-order.server";
import { sponsorshipFlow } from "./wallet-sponsorship.server";
import { live } from "./wallet-reads.server";

type OrderReceipt =
  | ExternalLinkPending
  | ExternalLinkSettled
  | ExternalLinkFailed;

interface LinkReceiveShared {
  readonly liveLink: (
    link: AccountAddress,
    funded: FundedLink,
  ) => Effect.Effect<
    { readonly matched: boolean; readonly present: boolean },
    ChainUnreachable
  >;
  readonly settleOnUnclaimedFunds: (
    unclaimedFunds: UnclaimedFundsId,
  ) => Effect.Effect<
    {
      readonly checking: boolean;
      readonly current: ReadonlyArray<StoredAssetOrder>;
    },
    StoreFailure | ChainUnreachable
  >;
  readonly unclaimedFundsGone: (
    unclaimedFunds: UnclaimedFundsId,
  ) => Effect.Effect<UnclaimedFundsGone, StoreFailure | ChainUnreachable>;
  readonly settled: (
    stored: AssetAuthorized,
  ) => Effect.Effect<ReconciledStep, StoreFailure | ChainUnreachable>;
}

const isExternalReceipt = (
  step: ExternalLinkStep | ReconciledStep,
): step is OrderReceipt =>
  Predicate.isTagged(step, "ExternalLinkPending") ||
  Predicate.isTagged(step, "ExternalLinkSettled") ||
  Predicate.isTagged(step, "ExternalLinkFailed");

const externalStep = (
  receipt: ReconciledStep,
): Effect.Effect<OrderReceipt, StoreFailure> =>
  isExternalReceipt(receipt)
    ? Effect.succeed(receipt)
    : Effect.fail(
        new StoreFailure({
          cause: new Error("External link order produced a wallet step"),
        }),
      );

export const externalLinkClaimFlow = (shared: LinkReceiveShared) =>
  Effect.gen(function* () {
    const chain = yield* Chain;
    const orders = yield* AssetOrders;
    const transfers = yield* Transfers;
    const sponsorship = yield* sponsorshipFlow;

    const reconcileExternal = (stored: AssetAuthorized) =>
      shared.settled(stored).pipe(Effect.flatMap(externalStep));

    const attempted = Effect.fn("Wallet.attemptedClaim")(function* (
      order: ExternalLinkOrder,
      approval: Option.Option<Approval>,
      storedOrder: StoredOrder,
    ): Effect.fn.Return<ExternalLinkStep, StoreFailure | ChainUnreachable> {
      if (!chain.validAddress(order.link))
        return new InvalidAddress({ address: order.link });

      if (!chain.validAddress(order.destination))
        return new InvalidAddress({ address: order.destination });

      const existing = yield* orders.find(order.id);

      if (Option.isSome(existing)) {
        if (!sameStoredOrder(existing.value.order, storedOrder))
          return yield* new StoreFailure({
            cause: new Error(
              "Asset order id cannot identify a different order",
            ),
          });

        if (Predicate.isTagged(existing.value, "AssetConcluded"))
          return yield* externalStep(existing.value.receipt);

        if (Predicate.isTagged(existing.value, "AssetAuthorized"))
          return yield* reconcileExternal(existing.value);
      }

      const funded = yield* transfers.fundedLink(order.link);

      if (
        Option.isNone(funded) ||
        funded.value.unclaimedFunds !== order.unclaimedFunds
      )
        return new NotClaimable({ claimableAt: Option.none() });

      const { checking } = yield* shared.settleOnUnclaimedFunds(
        order.unclaimedFunds,
      );

      if (checking) return new PaymentLinkChecking();

      const { matched, present } = yield* shared.liveLink(
        order.link,
        funded.value,
      );

      if (!matched)
        return present
          ? new NotClaimable({ claimableAt: Option.none() })
          : yield* shared.unclaimedFundsGone(order.unclaimedFunds);

      const { asset, amount } = funded.value;
      const receivingAccount = chain.receivingAccount(order.destination);

      if (receivingAccount === order.link)
        return new LinkUnclaimable({ reason: "destination_is_link" });

      if (chain.issuedBy(asset, receivingAccount))
        return new LinkUnclaimable({ reason: "destination_is_issuer" });

      const rule = yield* chain.memoRule(order.destination);

      const refusal = memoRefusal(
        order,
        new ExternalRecipient({ address: order.destination }),
        rule,
      );

      if (Option.isSome(refusal)) return refusal.value;

      const memoRequired = Predicate.isTagged(rule, "MemoRequired");

      const blocker = yield* chain.receiveBlocker(
        receivingAccount,
        asset,
        amount,
      );

      if (Option.isSome(blocker))
        return new RecipientCannotReceive({
          address: receivingAccount,
          reason: blocker.value,
        });

      const terms: LinkReceive = {
        link: order.link,
        destination: order.destination,
        unclaimedFunds: order.unclaimedFunds,
        asset,
        amount,
        memo: order.memo,
      };

      const prepared = yield* chain.prepareLinkReceive(terms);

      if (prepared instanceof LinkUnclaimable) return prepared;

      const current = (request: SigningRequest) =>
        chain.draftCurrent(
          request,
          DraftPurpose.LinkReceive({ receive: prepared }),
        );

      const proposed = Option.filter(existing, (stored) =>
        Predicate.isTagged(stored, "AssetProposed"),
      );

      if (
        Option.isSome(proposed) &&
        (yield* live(proposed.value.request)) &&
        (yield* current(proposed.value.request))
      ) {
        const stored = proposed.value;

        if (Option.isNone(approval))
          return new ExternalLinkDraft({
            request: stored.request,
            memoRequired,
          });

        const sealed = yield* chain
          .seal(stored.request, approval.value, order.link)
          .pipe(ifApproved);

        if (Option.isNone(sealed) || !(yield* current(stored.request)))
          return new ExternalLinkDraft({
            request: stored.request,
            memoRequired,
          });

        const authorized = yield* orders.authorizeExternal(
          stored,
          sealed.value,
          yield* sponsorship.admission(`asset:${order.id}`, sealed.value),
        );

        return yield* Match.valueTags(authorized, {
          SlotOccupied: () => Effect.succeed(new PaymentLinkChecking()),
          SponsorshipUnavailable: Effect.succeed,
          AssetAuthorized: reconcileExternal,
          AssetConcluded: (concluded) => externalStep(concluded.receipt),
          AssetProposed: (next) =>
            Effect.succeed(
              new ExternalLinkDraft({ request: next.request, memoRequired }),
            ),
        });
      }

      const request = yield* chain.draftLinkReceive(prepared);

      const stored = Option.isSome(proposed)
        ? yield* orders.redraft(proposed.value, request, Option.none())
        : yield* orders.propose(storedOrder, request, Option.none());

      return yield* Match.valueTags(stored, {
        AssetAuthorized: reconcileExternal,
        AssetConcluded: (concluded) => externalStep(concluded.receipt),
        AssetProposed: (next) =>
          Effect.succeed(
            new ExternalLinkDraft({ request: next.request, memoRequired }),
          ),
      });
    });

    return Effect.fn("Wallet.claimPaymentLink")(function* (
      order: ExternalLinkOrder,
      approval: Option.Option<Approval>,
      payout: Option.Option<PayoutTerms> = Option.none(),
    ): Effect.fn.Return<ExternalLinkStep, StoreFailure | ChainUnreachable> {
      const storedOrder = toStoredExternalOrder(order, payout);

      return yield* orSignedMeanwhile(
        orders,
        storedOrder,
        yield* attempted(order, approval, storedOrder),
        {
          is: isExternalReceipt,
          authorized: reconcileExternal,
          concluded: externalStep,
        },
      );
    });
  });
