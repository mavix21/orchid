import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import {
  type Approval,
  AssetOrderId,
  ExternalLinkDraft,
  ExternalLinkOrder,
  ExternalLinkPending,
  type ExternalLinkStep,
  MemoNotAllowed,
  type WalletPort,
  type WalletUnavailable,
  forbidsMemo,
  sameAsset,
  sameMemo,
} from "../contract";
import { type ClaimIssue, claimTurns } from "./claim-turns";
import { type LinkCode, opensLink } from "./link-code";
import { OpenedLink, openLink } from "./link-receive";
import {
  baseAccountOf,
  isIssuedBy,
  network,
  readDraft,
} from "../device-network";
import {
  DraftRejected,
  type ExternalLinkIntent,
  ExternalLinkReview,
  type LinkReceiveTarget,
  LinkCodeMismatch,
  type ReviewExternalLinkOutcome,
} from "./outcomes";
import { type DraftTiming, draftTiming } from "./payment-reviews";
import { approveWithLinkCode } from "./signing";

const externalReviewJson = Schema.encodeSync(
  Schema.fromJsonString(ExternalLinkReview),
);

const externalReviewFromJson = Schema.decodeSync(
  Schema.fromJsonString(ExternalLinkReview),
);

export const externalReviewOf = (
  order: ExternalLinkOrder,
  draft: ExternalLinkDraft,
  redrafted: boolean,
  target: LinkReceiveTarget,
) => {
  const facts = readDraft(draft.request);

  if (
    Option.isNone(facts) ||
    !Predicate.isTagged(facts.value, "LinkReceiveFacts")
  )
    return Option.none();

  const receive = facts.value;
  const baseDestination = baseAccountOf(receive.destination);

  if (
    receive.link !== order.link ||
    order.link !== target.link ||
    receive.unclaimedFunds !== order.unclaimedFunds ||
    order.unclaimedFunds !== target.unclaimedFunds ||
    receive.destination !== order.destination ||
    baseDestination === receive.link ||
    receive.channel === receive.link ||
    receive.reserveSponsor === receive.link ||
    !sameAsset(receive.asset, target.asset) ||
    receive.amount !== target.amount ||
    isIssuedBy(receive.asset, baseDestination) ||
    (forbidsMemo(receive.destination) && receive.memo !== undefined) ||
    !sameMemo(receive.memo, order.memo) ||
    (draft.memoRequired && receive.memo === undefined)
  )
    return Option.none();

  return Option.some({
    maxTime: receive.maxTime,
    review: new ExternalLinkReview({
      order,
      draft,
      redrafted,
      network,
      link: target.link,
      unclaimedFunds: target.unclaimedFunds,
      destination: receive.destination,
      asset: target.asset,
      amount: target.amount,
      memo: receive.memo,
      memoRequired: draft.memoRequired,
      sender: target.sender,
    }),
  });
};

const externalStanding = (
  shown: ExternalLinkReview,
  nowMillis: number,
): DraftTiming => {
  const derived = externalReviewOf(
    shown.order,
    shown.draft,
    shown.redrafted,
    shown,
  );

  return Option.isNone(derived) ||
    externalReviewJson(derived.value.review) !== externalReviewJson(shown)
    ? "stale"
    : draftTiming(derived.value.maxTime, shown.draft.request, nowMillis);
};

export function deviceExternalLinkClaim<
  Refusal extends { readonly _tag: string } = never,
>(
  port: Pick<WalletPort, "paymentLink"> & {
    claimPaymentLink(
      order: ExternalLinkOrder,
      approval: Option.Option<Approval>,
    ): Effect.Effect<ExternalLinkStep | NoInfer<Refusal>, WalletUnavailable>;
  },
  state: Ref.Ref<ClaimIssue>,
) {
  type Outcome = ReviewExternalLinkOutcome | Refusal;

  const standingNow = (shown: ExternalLinkReview) =>
    Effect.map(DateTime.now, (now) =>
      externalStanding(shown, DateTime.toEpochMillis(now)),
    );

  const turns = claimTurns<
    ExternalLinkOrder,
    ExternalLinkDraft,
    Exclude<ExternalLinkStep, ExternalLinkDraft> | Refusal,
    ExternalLinkReview
  >(state, {
    submit: port.claimPaymentLink,
    isDraft: (step) => step instanceof ExternalLinkDraft,
    isPending: (outcome) => outcome instanceof ExternalLinkPending,
    json: externalReviewJson,
    concluded: () => Effect.void,
  });

  const presenter = (order: ExternalLinkOrder, target: LinkReceiveTarget) => ({
    reviewOf: (draft: ExternalLinkDraft, redrafted: boolean) =>
      externalReviewOf(order, draft, redrafted, target),
    standingNow,
  });

  const review = Effect.fn("Device.reviewExternalLinkClaim")(function* (
    code: LinkCode,
    intent: ExternalLinkIntent,
  ): Effect.fn.Return<Outcome, WalletUnavailable> {
    if (forbidsMemo(intent.destination) && intent.memo !== undefined)
      return new MemoNotAllowed({ reason: "muxed" });

    const target = yield* openLink(port, code);

    if (!(target instanceof OpenedLink)) return target;

    const order = new ExternalLinkOrder({
      id: Schema.decodeSync(AssetOrderId)(crypto.randomUUID()),
      link: target.link,
      unclaimedFunds: target.unclaimedFunds,
      destination: intent.destination,
      memo: intent.memo,
    });

    return yield* turns.review(order, presenter(order, target));
  });

  const confirm = Effect.fn("Device.confirmExternalLinkClaim")(function* (
    shown: ExternalLinkReview,
    code: LinkCode,
  ): Effect.fn.Return<Outcome, WalletUnavailable> {
    if (!opensLink(code, shown.link)) return new LinkCodeMismatch();

    const { issued: snapshot } = yield* Ref.get(state);

    if (Option.isNone(snapshot) || snapshot.value !== externalReviewJson(shown))
      return new DraftRejected();

    const presented = externalReviewFromJson(snapshot.value);
    const standing = yield* standingNow(presented);

    if (standing === "expiring")
      return yield* turns.redraft(
        snapshot.value,
        presented,
        presenter(presented.order, presented),
      );

    if (standing !== "current") return new DraftRejected();

    if (!(yield* turns.consume(snapshot.value))) return new DraftRejected();

    const approval = approveWithLinkCode(code, presented.draft.request);

    return yield* turns.release(presented.order, approval);
  });

  const resume = (shown: ExternalLinkReview) =>
    turns.review(shown.order, presenter(shown.order, shown));

  return { review, confirm, resume };
}
