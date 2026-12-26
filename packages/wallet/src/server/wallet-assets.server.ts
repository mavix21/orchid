import { Transfers } from "./Transfers.server";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";
import * as Option from "effect/Option";
import {
  type Approval,
  AssetOrder,
  AssetStep,
  AssetDraft,
  AssetBusy,
  AssetUnsupported,
  InvalidAddress,
  NotClaimable,
  NotOpened,
  RecipientCannotReceive,
  SenderBusy,
  TrustlineLimitReached,
  TrustlineNotEmpty,
  Unchanged,
  baseAsset,
  sameAsset,
  needsTrustline,
} from "../contract";
import { type AssetPlan, ClaimPlan } from "./asset-plan.server";
import { maxSponsoredTrustlines } from "../policy";
import {
  AssetOrders,
  AssetAuthorized,
  assetPending,
  orderPending,
} from "./AssetOrders.server";
import {
  type Applied,
  Chain,
  type ChainUnreachable,
  DraftPurpose,
  type Expired,
  type Rejected,
  ifApproved,
} from "./Chain.server";
import { Directory, StoreFailure } from "./Directory.server";
import {
  isWalletReceipt,
  linkReceiveFlow,
  walletStep,
} from "./wallet-link-receive.server";
import { orSignedMeanwhile, sameStoredOrder } from "./overtaken-order.server";
import { transferReconcileFlow } from "./wallet-reconcile.server";
import { sponsorshipFlow } from "./wallet-sponsorship.server";
import { live } from "./wallet-reads.server";

export const assetFlow = Effect.gen(function* () {
  const chain = yield* Chain;
  const orders = yield* AssetOrders;
  const directory = yield* Directory;
  const transfers = yield* Transfers;
  const reconcileTransfer = yield* transferReconcileFlow;
  const sponsorship = yield* sponsorshipFlow;

  const reconcileOrder = Effect.fn("Wallet.reconcileAsset")(function* (
    stored: AssetAuthorized,
  ) {
    const evidence = yield* chain.settlement(stored.sealed);

    const concluded = (decided: Applied | Rejected | Expired) =>
      orders
        .conclude(stored.order.id, decided)
        .pipe(Effect.map((done) => done.receipt));

    return yield* Match.valueTags(evidence, {
      Applied: concluded,
      Rejected: concluded,
      Expired: concluded,
      Undecided: () =>
        chain.submit(stored.sealed).pipe(
          Effect.catch((failure) =>
            Effect.logWarning("Asset order resubmission failed", failure),
          ),
          Effect.as(orderPending(stored)),
        ),
    });
  });

  const links = yield* linkReceiveFlow(reconcileOrder);

  const reconcile = (stored: AssetAuthorized) =>
    Predicate.isTagged(stored.order.action, "ReceiveLink") ||
    Predicate.isTagged(stored.order.action, "ReceiveLinkExternal")
      ? links.settled(stored)
      : reconcileOrder(stored);

  const stillPending = (step: Effect.Success<ReturnType<typeof reconcile>>) =>
    Predicate.isTagged(step, "AssetPending") ||
    Predicate.isTagged(step, "ExternalLinkPending");

  const reconcileWallet = (stored: AssetAuthorized) =>
    reconcile(stored).pipe(Effect.flatMap(walletStep));

  const attempted = Effect.fn("Wallet.attemptedOrder")(function* (
    order: AssetOrder,
    approval: Option.Option<Approval>,
  ): Effect.fn.Return<AssetStep, StoreFailure | ChainUnreachable> {
    if (!chain.validAddress(order.wallet))
      return new InvalidAddress({ address: order.wallet });

    if (
      (Predicate.isTagged(order.action, "OpenTrustline") ||
        Predicate.isTagged(order.action, "CloseTrustline")) &&
      !chain.validAsset(order.action.asset)
    )
      return new AssetUnsupported({ reason: "issuer_missing" });

    const row = yield* directory.byAddress(order.wallet);

    const opening =
      Option.isSome(row) &&
      row.value.status === "opening" &&
      Predicate.isTagged(order.action, "ReceiveLink");

    if (Option.isNone(row) || (row.value.status !== "active" && !opening))
      return new NotOpened();
    const existing = yield* orders.find(order.id);

    if (Option.isSome(existing)) {
      if (
        !(existing.value.order instanceof AssetOrder) ||
        !sameStoredOrder(existing.value.order, order)
      )
        return yield* new StoreFailure({
          cause: new Error("Asset order id cannot identify a different order"),
        });

      if (Predicate.isTagged(existing.value, "AssetConcluded"))
        return yield* walletStep(existing.value.receipt);

      if (Predicate.isTagged(existing.value, "AssetAuthorized"))
        return yield* reconcileWallet(existing.value);
    }

    const paying = yield* transfers.latestFrom(order.wallet);

    if (
      Option.isSome(paying) &&
      Predicate.isTagged(paying.value, "Authorized")
    ) {
      const receipt = yield* reconcileTransfer(paying.value);

      if (Predicate.isTagged(receipt, "Pending"))
        return new SenderBusy({ inFlight: receipt });
    }

    const held = yield* orders.inFlightFor(order.wallet);

    if (Option.isSome(held) && stillPending(yield* reconcile(held.value)))
      return new AssetBusy({ inFlight: assetPending(held.value) });

    let plan: AssetPlan;
    const action = order.action;

    if (Predicate.isTagged(action, "ReceiveLink"))
      return yield* links.receive(order, action, approval, existing, opening);

    if (Predicate.isTagged(action, "ClaimUnclaimedFunds")) {
      const entries = yield* chain.unclaimedFunds([action.unclaimedFunds]);
      const entry = entries[0];

      if (!entry)
        return yield* links.unclaimedFundsGone(
          action.unclaimedFunds,
          Option.some(order.wallet),
        );

      const claim = entry.claimOf(order.wallet);
      const now = yield* DateTime.now;

      if (!Option.exists(claim, (item) => item.claimableAt(now)))
        return new NotClaimable({ claimableAt: Option.none() });

      plan = ClaimPlan.make({ unclaimedFunds: action.unclaimedFunds });

      if (needsTrustline(entry.asset)) {
        const blocker = yield* chain.receiveBlocker(
          order.wallet,
          entry.asset,
          entry.amount,
        );

        if (Option.isSome(blocker)) {
          if (blocker.value === "no_account") return new NotOpened();

          if (blocker.value !== "no_trustline")
            return new RecipientCannotReceive({
              address: order.wallet,
              reason: blocker.value,
            });

          plan = ClaimPlan.make({
            unclaimedFunds: action.unclaimedFunds,
            opens: entry.asset,
          });
        }
      }
    } else {
      plan = action;
    }

    const asset = Predicate.isTagged(plan, "ClaimPlan")
      ? plan.opens
      : plan.asset;

    if (asset) {
      if (chain.issuedBy(asset, order.wallet))
        return new AssetUnsupported({ reason: "self_issued" });
      const state = yield* chain.holdings(order.wallet, [asset]);

      if (Option.isNone(state)) return new NotOpened();
      const line = state.value.lines[0];

      if (Predicate.isTagged(plan, "CloseTrustline")) {
        if (sameAsset(asset, baseAsset))
          return new AssetUnsupported({ reason: "base_asset" });

        if (!line) return new Unchanged();

        if (line.balance > 0n)
          return new TrustlineNotEmpty({ balance: line.balance });
      } else {
        if (line && Predicate.isTagged(plan, "OpenTrustline"))
          return new Unchanged();

        if (!line) {
          if (state.value.trustlineSlotsUsed >= maxSponsoredTrustlines)
            return new TrustlineLimitReached({
              limit: maxSponsoredTrustlines,
            });
          const issuer = yield* chain.issuer(asset);

          if (Option.isNone(issuer))
            return new AssetUnsupported({ reason: "issuer_missing" });

          if (issuer.value.authRequired)
            return new AssetUnsupported({ reason: "authorization_required" });
        }
      }
    }

    if (
      Option.isSome(existing) &&
      Predicate.isTagged(existing.value, "AssetProposed") &&
      (yield* live(existing.value.request))
    ) {
      const stored = existing.value;

      const current = yield* chain.draftCurrent(
        stored.request,
        DraftPurpose.AssetChange({ address: order.wallet, plan }),
      );

      if (current) {
        if (Option.isNone(approval))
          return new AssetDraft({ request: stored.request });

        const sealed = yield* chain
          .seal(stored.request, approval.value, order.wallet)
          .pipe(ifApproved);

        if (Option.isNone(sealed))
          return new AssetDraft({ request: stored.request });

        const authorized = yield* orders.authorize(
          stored,
          sealed.value,
          yield* sponsorship.admission(`asset:${order.id}`, sealed.value),
        );

        return yield* Match.valueTags(authorized, {
          SlotOccupied: () =>
            Effect.succeed(new AssetDraft({ request: stored.request })),
          WalletInactive: () => Effect.succeed(new NotOpened()),
          SponsorshipUnavailable: Effect.succeed,
          AssetAuthorized: reconcileWallet,
          AssetConcluded: (concluded) => walletStep(concluded.receipt),
          AssetProposed: (proposed) =>
            Effect.succeed(new AssetDraft({ request: proposed.request })),
        });
      }
    }

    if (Predicate.isTagged(plan, "OpenTrustline")) {
      const unsponsored = yield* sponsorship.refusal("trustline");

      if (Option.isSome(unsponsored)) return unsponsored.value;
    }

    const request = yield* chain.draftAsset(order.wallet, plan);

    const opens = Predicate.isTagged(plan, "ClaimPlan")
      ? Option.fromUndefinedOr(plan.opens)
      : Option.none();

    const stored =
      Option.isSome(existing) &&
      Predicate.isTagged(existing.value, "AssetProposed")
        ? yield* orders.redraft(existing.value, request, opens)
        : yield* orders.propose(order, request, opens);

    return yield* Match.valueTags(stored, {
      AssetAuthorized: reconcileWallet,
      AssetConcluded: (concluded) => walletStep(concluded.receipt),
      AssetProposed: (proposed) =>
        Effect.succeed(new AssetDraft({ request: proposed.request })),
    });
  });

  const manage = Effect.fn("Wallet.manage")(function* (
    order: AssetOrder,
    approval: Option.Option<Approval>,
  ): Effect.fn.Return<AssetStep, StoreFailure | ChainUnreachable> {
    return yield* orSignedMeanwhile(
      orders,
      order,
      yield* attempted(order, approval),
      {
        is: isWalletReceipt,
        authorized: reconcileWallet,
        concluded: walletStep,
      },
    );
  });

  return {
    manage,
    claimPaymentLink: links.claimExternal,
    reconcile,
    reconcilePending: (stored: AssetAuthorized) =>
      reconcile(stored).pipe(Effect.map(stillPending)),
    paymentLink: links.paymentLink,
    cleanUpReceivedLink: links.cleanUpReceived,
  };
});
