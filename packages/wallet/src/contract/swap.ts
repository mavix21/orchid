import * as Schema from "effect/Schema";
import { Amount, Asset, PositiveAmount } from "./assets";
import { AccountAddress } from "./identity";

export const SwapQuote = Schema.Struct({
  network: Schema.Literals(["testnet", "mainnet"]),
  source: Asset,
  destination: Asset,
  input: PositiveAmount,
  netOutput: PositiveAmount,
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

export const swapLifetime = 45;
