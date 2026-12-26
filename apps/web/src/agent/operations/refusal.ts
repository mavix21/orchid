import * as Schema from "effect/Schema";

export const RefusalReason = Schema.Literals([
  "wallet_not_ready",
  "wallet_unavailable",
  "unknown_recipient",
  "invalid_address",
  "asset_not_held",
  "amount_invalid",
  "insufficient_balance",
  "memo_required",
  "memo_not_from_user",
  "memo_invalid",
  "memo_not_allowed",
  "recipient_cannot_receive",
  "sender_busy",
  "link_limit_reached",
  "sponsorship_unavailable",
  "asset_unsupported",
  "link_not_found",
]);

export type RefusalReason = typeof RefusalReason.Type;

export class Refusal extends Schema.TaggedError<Refusal>()("Refusal", {
  reason: RefusalReason,
}) {}
