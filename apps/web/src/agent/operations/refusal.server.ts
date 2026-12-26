import type { AssessmentStep, RecipientStep } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { Refusal, type RefusalReason } from "./refusal";

export { Refusal, RefusalReason } from "./refusal";

export const refused = (reason: RefusalReason) => new Refusal({ reason });

export const unavailable = Effect.mapError(() => refused("wallet_unavailable"));

export const recipientRefusalOf = (
  step: Exclude<RecipientStep, { readonly _tag: "RecipientCheck" }>,
) =>
  Match.value(step).pipe(
    Match.tagsExhaustive({
      UnknownRecipient: () => refused("unknown_recipient"),
      InvalidAddress: () => refused("invalid_address"),
    }),
  );

export const assessmentRefusalOf = (
  step: Exclude<AssessmentStep, { readonly _tag: "TransferAssessment" }>,
) =>
  Match.value(step).pipe(
    Match.tagsExhaustive({
      NotOpened: () => refused("wallet_not_ready"),
      UnknownRecipient: () => refused("unknown_recipient"),
      InsufficientBalance: () => refused("insufficient_balance"),
      SenderBusy: () => refused("sender_busy"),
      InvalidAddress: () => refused("invalid_address"),
      ExternalMemoRequired: () => refused("memo_required"),
      MemoNotAllowed: () => refused("memo_not_allowed"),
      RecipientCannotReceive: () => refused("recipient_cannot_receive"),
      UnclaimedFundsLimitReached: () => refused("link_limit_reached"),
      SponsorshipUnavailable: () => refused("sponsorship_unavailable"),
      AssetUnsupported: () => refused("asset_unsupported"),
    }),
  );
