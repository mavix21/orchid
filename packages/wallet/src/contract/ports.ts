import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type { Approval } from "./approval";
import type { AssetOrder, AssetOrderId } from "./asset-orders";
import type {
  BackupEnrollment,
  PasskeyAssertion,
  PasskeyChallenge,
  RestoreStep,
  SessionStep,
} from "./backup";
import type { WalletUnavailable } from "./failures";
import type { HumanCheckToken } from "./human-check";
import type { AccountAddress } from "./identity";
import type { PaymentLinkReceipt } from "./payment-links";
import type { PaymentRequestId, PaymentRequestPort } from "./payment-requests";
import type { LocalCurrency, PayoutStep } from "./payouts";
import type {
  DraftSwapStep,
  SwapFundsStep,
  SwapOrder,
  SwapReceiptStep,
  SwapStep,
  SwapTerms,
} from "./swap";
import type {
  ActivityCursor,
  AssetStep,
  EnrollStep,
  EnrollmentChallengeStep,
  ExternalLinkOrder,
  ExternalLinkStep,
  OpenStep,
  Overview,
  PayPaymentRequestStep,
  PaymentLinkStep,
  PaymentLinksStep,
  PayoutClaimStep,
  PayoutOrder,
  PayoutQuoteStep,
  RequestActivityStep,
  ResolveReceiptStep,
  TransferOrder,
  TransferStep,
  WalletClaim,
} from "./index";

export interface WalletPort<E = WalletUnavailable> {
  overview(address: AccountAddress): Effect.Effect<Overview, E>;
  open(
    claim: WalletClaim,
    approval: Option.Option<Approval>,
    humanCheck?: Option.Option<HumanCheckToken>,
  ): Effect.Effect<OpenStep, E>;
  transfer(
    order: TransferOrder,
    approval: Option.Option<Approval>,
  ): Effect.Effect<TransferStep, E>;
  manage(
    order: AssetOrder,
    approval: Option.Option<Approval>,
  ): Effect.Effect<AssetStep, E>;
  paymentLinks(address: AccountAddress): Effect.Effect<PaymentLinksStep, E>;
  paymentLink(link: AccountAddress): Effect.Effect<PaymentLinkStep, E>;
  claimPaymentLink(
    order: ExternalLinkOrder,
    approval: Option.Option<Approval>,
  ): Effect.Effect<ExternalLinkStep, E>;
  resolvePaymentLink(
    sender: AccountAddress,
    receipt: PaymentLinkReceipt,
  ): Effect.Effect<ResolveReceiptStep, E>;
  quotePayout(
    link: AccountAddress,
    currency: LocalCurrency,
  ): Effect.Effect<PayoutQuoteStep, E>;
  requestPayout(
    order: PayoutOrder,
    approval: Option.Option<Approval>,
  ): Effect.Effect<PayoutClaimStep, E>;
  payout(id: AssetOrderId): Effect.Effect<PayoutStep, E>;
  restoreChallenge(): Effect.Effect<PasskeyChallenge, E>;
  enrollmentChallenge(
    claim: WalletClaim,
    humanCheck?: Option.Option<HumanCheckToken>,
  ): Effect.Effect<EnrollmentChallengeStep, E>;
  enroll(
    enrollment: BackupEnrollment,
    approval: Approval,
  ): Effect.Effect<EnrollStep, E>;
  restore(assertion: PasskeyAssertion): Effect.Effect<RestoreStep, E>;
  sessionChallenge(): Effect.Effect<PasskeyChallenge, E>;
  beginSession(assertion: PasskeyAssertion): Effect.Effect<SessionStep, E>;
}

export interface RequestPaymentsPort<E = WalletUnavailable> extends Pick<
  PaymentRequestPort<E>,
  "read" | "open" | "cancel"
> {
  pay(
    id: PaymentRequestId,
    order: TransferOrder,
    approval: Option.Option<Approval>,
  ): Effect.Effect<PayPaymentRequestStep, E>;
  activity(
    address: AccountAddress,
    before?: ActivityCursor,
    movedLedger?: number,
  ): Effect.Effect<RequestActivityStep, E>;
}

export interface SwapPort<E = WalletUnavailable> {
  swapFunds(wallet: AccountAddress): Effect.Effect<SwapFundsStep, E>;
  draftSwap(order: SwapOrder): Effect.Effect<DraftSwapStep, E>;
  swap(
    terms: SwapTerms,
    approval: Option.Option<Approval>,
  ): Effect.Effect<SwapStep, E>;
  swapReceipt(
    wallet: AccountAddress,
    route: SwapTerms["route"],
  ): Effect.Effect<SwapReceiptStep, E>;
}
