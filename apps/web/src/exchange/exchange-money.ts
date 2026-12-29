import {
  Amount,
  type Asset,
  type DollarPrices,
  type SwapBalance,
  type SwapTerms,
  baseAsset,
  dollarPriceScale,
  formatAmount,
  nativeAsset,
  precisionOf,
  sameAsset,
} from "@workspace/wallet";
import * as Option from "effect/Option";

import { dollarsLabel } from "@/portfolio/exchange-rates";
import { amountLabel, centDigits } from "@/send/money";
import { m } from "@/paraglide/messages";

const largeAmountDecimals = 2;
const smallAmountDecimals = 5;

const unitOf = (asset: Asset) => 10n ** BigInt(precisionOf(asset).decimals);

const dollarPriceOf = (asset: Asset, { lumen }: DollarPrices) =>
  sameAsset(asset, baseAsset)
    ? Option.some(dollarPriceScale)
    : sameAsset(asset, nativeAsset)
      ? Option.map(lumen, ({ price }): bigint => price)
      : Option.none();

const rounded = (amount: bigint, asset: Asset) => {
  const decimals =
    amount >= unitOf(asset) ? largeAmountDecimals : smallAmountDecimals;

  const step = 10n ** BigInt(precisionOf(asset).decimals - decimals);

  return Amount.make(((amount + step / 2n) / step) * step);
};

export const estimatedReceipt = (
  amount: Amount,
  source: Asset,
  destination: Asset,
  prices: DollarPrices,
): Option.Option<Amount> =>
  Option.map(
    Option.all([
      dollarPriceOf(source, prices),
      dollarPriceOf(destination, prices),
    ]),
    ([sold, bought]) =>
      rounded(
        (amount * sold * unitOf(destination)) / (bought * unitOf(source)),
        destination,
      ),
  );

export const exactMoneyLabel = (amount: Amount, asset: Asset) => {
  if (!sameAsset(asset, baseAsset)) return amountLabel(amount, asset);

  const [whole, fraction] = formatAmount(amount, precisionOf(asset)).split(".");

  return fraction === undefined
    ? `$${whole}`
    : `$${whole}.${fraction.padEnd(centDigits, "0")}`;
};

const oneCent = 10n ** BigInt(precisionOf(baseAsset).decimals - centDigits);

export const moneyLabel = (amount: Amount, asset: Asset) =>
  sameAsset(asset, baseAsset) && (amount === 0n || amount >= oneCent)
    ? dollarsLabel(amount)
    : exactMoneyLabel(amount, asset);

export const rateLabel = ({
  source,
  destination,
  input,
  netOutput,
}: SwapTerms) => {
  const perUnit = (netOutput * unitOf(source)) / input;
  const step = 10n ** BigInt(precisionOf(destination).decimals - 4);
  const price = perUnit >= step ? (perUnit / step) * step : perUnit;

  return `${exactMoneyLabel(Amount.make(unitOf(source)), source)} = ${exactMoneyLabel(Amount.make(price), destination)}`;
};

export const currencyName = (asset: Asset) =>
  sameAsset(asset, baseAsset) ? m.portfolio_dollars() : asset.code;

export const spendableOf = (
  balances: ReadonlyArray<SwapBalance>,
  asset: Asset,
) =>
  balances.find((balance) => sameAsset(balance.asset, asset))?.spendable ??
  Amount.make(0n);
