import {
  Amount,
  type Asset,
  Balance,
  baseAsset,
  nativeAsset,
  precisionOf,
  sameAsset,
} from "@workspace/wallet";
import * as Arr from "effect/Array";
import * as Option from "effect/Option";

import { amountLabel, centDigits, moneyDigits } from "@/send/money";

const hundredthsPerUnit = 100n;

const solesHundredthsPerDollar = 375n;

const dollarHundredthsPerLumen = 24n;

const unitsPerCent =
  10n ** BigInt(precisionOf(baseAsset).decimals - centDigits);

const convertedToCents = (amount: Amount, hundredthsRate: bigint) => {
  const divisor = hundredthsPerUnit * unitsPerCent;
  const cents = (amount * hundredthsRate + divisor / 2n) / divisor;

  return Amount.make(cents * unitsPerCent);
};

export const dollarsOf = ({ asset, amount }: Balance): Option.Option<Amount> =>
  sameAsset(asset, baseAsset)
    ? Option.some(amount)
    : sameAsset(asset, nativeAsset)
      ? Option.some(convertedToCents(amount, dollarHundredthsPerLumen))
      : Option.none();

export const estimatedTotal = (balances: ReadonlyArray<Balance>) =>
  Amount.make(
    Arr.getSomes(balances.map(dollarsOf)).reduce(
      (total, dollars) => total + dollars,
      0n,
    ),
  );

const moneyLabel = (amount: Amount) => {
  const { whole, cents } = moneyDigits(amount);

  return `${whole}.${cents}`;
};

export const dollarsLabel = (dollars: Amount) => `$${moneyLabel(dollars)}`;

const exactDollarsOf = ({ asset, amount }: Balance): Option.Option<Amount> =>
  sameAsset(asset, baseAsset) && amount % unitsPerCent === 0n
    ? Option.some(amount)
    : Option.none();

export const exactAmountLabel = (amount: Amount, asset: Asset) =>
  Option.match(exactDollarsOf(Balance.make({ asset, amount })), {
    onNone: () => amountLabel(amount, asset),
    onSome: dollarsLabel,
  });

export const exactDollarTotal = (
  balances: ReadonlyArray<Balance>,
): Option.Option<Amount> =>
  Option.map(Option.all(balances.map(exactDollarsOf)), (dollars) =>
    Amount.make(dollars.reduce((total, amount) => total + amount, 0n)),
  );

export const solesLabel = (dollars: Amount) =>
  `S/ ${moneyLabel(convertedToCents(dollars, solesHundredthsPerDollar))}`;
