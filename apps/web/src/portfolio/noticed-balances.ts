import {
  AccountAddress,
  Amount,
  Asset,
  type Balance,
  type Holding,
  baseAsset,
  sameAsset,
} from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const NoticedCurrency = Schema.Struct({
  asset: Asset,
  held: Amount,
  viewed: Amount,
});

type NoticedCurrency = typeof NoticedCurrency.Type;

export const NoticedBalances = Schema.Struct({
  address: AccountAddress,
  checkedAt: Schema.DateTimeUtcFromString,
  currencies: Schema.Array(NoticedCurrency),
});

export type NoticedBalances = typeof NoticedBalances.Type;

const otherCurrencies = ({ balances }: Pick<Holding, "balances">) =>
  balances.filter(({ asset }) => !sameAsset(asset, baseAsset));

const knownCurrency = (
  { currencies }: NoticedBalances,
  asset: Asset,
): NoticedCurrency =>
  currencies.find((currency) => sameAsset(currency.asset, asset)) ?? {
    asset,
    held: Amount.make(0n),
    viewed: Amount.make(0n),
  };

const noticedCurrency = (
  previous: NoticedBalances,
  { asset, amount }: Balance,
): NoticedCurrency => {
  const { viewed } = knownCurrency(previous, asset);

  return { asset, held: amount, viewed: viewed < amount ? viewed : amount };
};

export const noticeHolding = (
  previous: Option.Option<NoticedBalances>,
  holding: Pick<Holding, "balances" | "profile">,
  readAt: DateTime.Utc,
): NoticedBalances => {
  const { address } = holding.profile;
  const balances = otherCurrencies(holding);

  return Option.match(
    Option.filter(previous, (noticed) => noticed.address === address),
    {
      onNone: () => ({
        address,
        checkedAt: readAt,
        currencies: balances.map(({ asset, amount }) => ({
          asset,
          held: amount,
          viewed: amount,
        })),
      }),
      onSome: (noticed) =>
        DateTime.isLessThan(readAt, noticed.checkedAt)
          ? noticed
          : {
              address,
              checkedAt: readAt,
              currencies: balances.map((balance) =>
                noticedCurrency(noticed, balance),
              ),
            },
    },
  );
};

export const viewBalances = (
  noticed: NoticedBalances,
  shown: Pick<Holding, "balances">,
): NoticedBalances => ({
  ...noticed,
  currencies: noticed.currencies.map((currency) =>
    shown.balances.some(
      ({ asset, amount }) =>
        sameAsset(asset, currency.asset) && amount === currency.held,
    )
      ? { ...currency, viewed: currency.held }
      : currency,
  ),
});

export const hasUnviewedBalance = ({ currencies }: NoticedBalances) =>
  currencies.some(({ held, viewed }) => held > viewed);
