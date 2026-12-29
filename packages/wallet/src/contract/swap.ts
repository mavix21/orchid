import * as Schema from "effect/Schema";
import { SigningRequest } from "./approval";
import {
  Amount,
  Asset,
  PositiveAmount,
  baseAsset,
  nativeAsset,
  sameAsset,
} from "./assets";
import { AccountAddress } from "./identity";
import { NotOpened, SlotOccupied, SponsorshipUnavailable } from "./standing";

export const SwapQuote = Schema.Struct({
  network: Schema.Literals(["testnet", "mainnet"]),
  source: Asset,
  destination: Asset,
  input: PositiveAmount,
  netOutput: PositiveAmount,
  sendMax: Schema.optionalKey(PositiveAmount),
});

export type SwapQuote = typeof SwapQuote.Type;

export const SwapTerms = Schema.Struct({
  ...SwapQuote.fields,
  wallet: AccountAddress,
  route: Schema.NonEmptyString,
  path: Schema.Array(Asset).check(Schema.isMaxLength(5)),
  minimum: PositiveAmount,
  commission: Amount,
  networkFeePaidByHolder: Amount,
  maxTime: Schema.Int.check(Schema.isGreaterThan(0)),
});

export type SwapTerms = typeof SwapTerms.Type;

export const sameSwapTerms = Schema.toEquivalence(SwapTerms);

export const swapMinimum = (output: PositiveAmount) =>
  PositiveAmount.make((output * 199n + 199n) / 200n);

export const swapMaximum = (input: PositiveAmount) =>
  PositiveAmount.make((input * 201n) / 200n);

export const swapLifetime = 45;

const swappableAssets: ReadonlyArray<Asset> = [nativeAsset, baseAsset];

export const isSwappable = (asset: Asset) =>
  swappableAssets.some((swappable) => sameAsset(swappable, asset));

const pair = {
  wallet: AccountAddress,
  network: SwapQuote.fields.network,
  source: Asset,
  destination: Asset,
};

export const SwapOrder = Schema.Union(
  [
    Schema.Struct({ ...pair, receive: PositiveAmount }),
    Schema.Struct({ ...pair, input: PositiveAmount }),
  ],
  { mode: "oneOf" },
);

export type SwapOrder = typeof SwapOrder.Type;

export const SwapDraft = Schema.TaggedStruct("SwapDraft", {
  terms: SwapTerms,
  currentSequence: Schema.String,
  request: SigningRequest,
});

export type SwapDraft = typeof SwapDraft.Type;

const SwapExpired = Schema.TaggedStruct("SwapExpired", {});

export const SwapPending = Schema.TaggedStruct("SwapPending", {
  expiresAt: Schema.DateTimeUtcFromString,
});

export const SwapSettled = Schema.TaggedStruct("SwapSettled", {
  spent: PositiveAmount,
  received: PositiveAmount,
  settledAt: Schema.DateTimeUtcFromString,
});

export const SwapFailed = Schema.TaggedStruct("SwapFailed", {
  reason: Schema.Literals([
    "expired",
    "rejected",
    "belowMinimum",
    "aboveMaximum",
  ]),
});

const SwapReceiptState = Schema.Union([SwapPending, SwapSettled, SwapFailed]);

const SwapRefusal = Schema.Union([
  NotOpened,
  SwapExpired,
  Schema.TaggedStruct("SwapMismatch", {}),
  Schema.TaggedStruct("UnsupportedSwap", {}),
  Schema.TaggedStruct("InsufficientFunds", {}),
  Schema.TaggedStruct("CannotReceive", {}),
  Schema.TaggedStruct("ReferenceUnavailable", {}),
  Schema.TaggedStruct("PoorStartingPrice", {}),
]);

export const DraftSwapStep = Schema.Union([
  SwapDraft,
  ...SwapRefusal.members,
  Schema.TaggedStruct("SwapUnavailable", {}),
  Schema.TaggedStruct("NoSwapPath", {}),
]);

export type DraftSwapStep = typeof DraftSwapStep.Type;

export const SwapStep = Schema.Union([
  ...SwapReceiptState.members,
  ...SwapRefusal.members,
  SlotOccupied,
  SponsorshipUnavailable,
]);

export type SwapStep = typeof SwapStep.Type;

export const SwapReceipt = Schema.TaggedStruct("SwapReceipt", {
  terms: SwapTerms,
  state: Schema.Union([...SwapReceiptState.members, SwapExpired]),
});

export type SwapReceipt = typeof SwapReceipt.Type;

export const SwapReceiptStep = Schema.Union([SwapReceipt, SwapExpired]);

export type SwapReceiptStep = typeof SwapReceiptStep.Type;

export const SwapBalance = Schema.Struct({
  asset: Asset,
  spendable: Amount,
});

export type SwapBalance = typeof SwapBalance.Type;

export const SwapFunds = Schema.TaggedStruct("SwapFunds", {
  balances: Schema.Array(SwapBalance),
  unresolved: Schema.OptionFromNullOr(SwapTerms.fields.route),
});

export type SwapFunds = typeof SwapFunds.Type;

export const SwapFundsStep = Schema.Union([SwapFunds, NotOpened]);

export type SwapFundsStep = typeof SwapFundsStep.Type;
