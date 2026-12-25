import type * as Effect from "effect/Effect";
import type {
  AccountAddress,
  AssetOrderId,
  Overview,
  PasskeyChallenge,
  LocalCurrency,
  PayoutDestination,
  PayoutQuote,
  TransferId,
  TransferIntent,
} from "../contract";
import type { LinkCode } from "./link-code";
import type {
  ConfirmLinkReceiveOutcome,
  ConfirmOpeningOutcome,
  ConfirmOutcome,
  ConfirmPaymentLinkOutcome,
  ConfirmReclaimOutcome,
  ConfirmSessionOutcome,
  DeviceOverview,
  ExternalLinkIntent,
  ExternalLinkReview,
  FollowPayoutOutcome,
  LinkReceiveReview,
  OpeningReview,
  PaymentLinkIntent,
  PaymentLinkOutcome,
  PaymentLinkTarget,
  PaymentLinksOutcome,
  PaymentReview,
  PayoutReview,
  QuotePayoutOutcome,
  ReclaimReview,
  ResolvePaymentLinkOutcome,
  RestoreOutcome,
  ResumeOutcome,
  RevealPaymentLinkOutcome,
  ReviewExternalLinkOutcome,
  ReviewLinkReceiveOutcome,
  ReviewOpeningOutcome,
  ReviewOutcome,
  ReviewPaymentLinkOutcome,
  ReviewPayoutOutcome,
  ReviewReclaimOutcome,
  SavedLinkTarget,
  SavedOutcome,
  SessionChallengeOutcome,
} from "./outcomes";

export interface WalletEffects {
  overview(): Effect.Effect<DeviceOverview>;
  adoptOverview(
    address: AccountAddress,
    prefetched: Overview,
  ): Effect.Effect<DeviceOverview>;
  saved(): Effect.Effect<SavedOutcome>;
  sessionChallenge(): Effect.Effect<SessionChallengeOutcome>;
  confirmSession(
    challenge: PasskeyChallenge,
  ): Effect.Effect<ConfirmSessionOutcome>;
  reviewOpening(usernameText: string): Effect.Effect<ReviewOpeningOutcome>;
  confirmOpening(review: OpeningReview): Effect.Effect<ConfirmOpeningOutcome>;
  restore(): Effect.Effect<RestoreOutcome>;
  cancelRestore(): Effect.Effect<void>;
  review(intent: TransferIntent): Effect.Effect<ReviewOutcome>;
  confirm(review: PaymentReview): Effect.Effect<ConfirmOutcome>;
  resume(id: TransferId): Effect.Effect<ResumeOutcome>;
  reviewPaymentLink(
    intent: PaymentLinkIntent,
  ): Effect.Effect<ReviewPaymentLinkOutcome>;
  confirmPaymentLink(
    review: PaymentReview,
  ): Effect.Effect<ConfirmPaymentLinkOutcome>;
  paymentLinks(): Effect.Effect<PaymentLinksOutcome>;
  resolvePaymentLink(): Effect.Effect<ResolvePaymentLinkOutcome>;
  revealPaymentLink(
    target: SavedLinkTarget,
  ): Effect.Effect<RevealPaymentLinkOutcome>;
  reviewReclaim(target: PaymentLinkTarget): Effect.Effect<ReviewReclaimOutcome>;
  confirmReclaim(review: ReclaimReview): Effect.Effect<ConfirmReclaimOutcome>;
  paymentLink(code: LinkCode): Effect.Effect<PaymentLinkOutcome>;
  reviewLinkReceive(code: LinkCode): Effect.Effect<ReviewLinkReceiveOutcome>;
  confirmLinkReceive(
    review: LinkReceiveReview,
    code: LinkCode,
  ): Effect.Effect<ConfirmLinkReceiveOutcome>;
  resumeLinkReceive(
    review: LinkReceiveReview,
  ): Effect.Effect<ReviewLinkReceiveOutcome>;
  reviewExternalLinkClaim(
    code: LinkCode,
    intent: ExternalLinkIntent,
  ): Effect.Effect<ReviewExternalLinkOutcome>;
  confirmExternalLinkClaim(
    review: ExternalLinkReview,
    code: LinkCode,
  ): Effect.Effect<ReviewExternalLinkOutcome>;
  resumeExternalLinkClaim(
    review: ExternalLinkReview,
  ): Effect.Effect<ReviewExternalLinkOutcome>;
  quotePayout(
    code: LinkCode,
    currency: LocalCurrency,
  ): Effect.Effect<QuotePayoutOutcome>;
  reviewPayout(
    code: LinkCode,
    destination: PayoutDestination,
    quote: PayoutQuote,
  ): Effect.Effect<ReviewPayoutOutcome>;
  confirmPayout(
    review: PayoutReview,
    code: LinkCode,
  ): Effect.Effect<ReviewPayoutOutcome>;
  followPayout(id: AssetOrderId): Effect.Effect<FollowPayoutOutcome>;
}

export type WalletClient = {
  readonly [K in keyof WalletEffects]: (
    ...input: Parameters<WalletEffects[K]>
  ) => Promise<Effect.Success<ReturnType<WalletEffects[K]>>>;
};
