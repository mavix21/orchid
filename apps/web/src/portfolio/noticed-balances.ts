import {
  AccountAddress,
  type ActivityEntry,
  Amount,
  Asset,
  type Balance,
  type Holding,
  PositiveAmount,
  baseAsset,
  sameAsset,
} from "@workspace/wallet";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { ListedEntry } from "@/activity/entry";

export class NoticedDeposit extends Schema.TaggedClass<NoticedDeposit>()(
  "NoticedDeposit",
  {
    id: Schema.String,
    asset: Asset,
    amount: PositiveAmount,
    lastCheckedAt: Schema.DateTimeUtcFromString,
    createdAt: Schema.DateTimeUtcFromString,
  },
) {}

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
  deposits: Schema.Array(NoticedDeposit),
});

export type NoticedBalances = typeof NoticedBalances.Type;

const keptDeposits = 20;

const isPositiveAmount = Schema.is(PositiveAmount);

const otherCurrencies = ({ balances }: Pick<Holding, "balances">) =>
  balances.filter(({ asset }) => !sameAsset(asset, baseAsset));

const noticedCurrency = (
  previous: NoticedBalances,
  { asset, amount }: Balance,
): NoticedCurrency => {
  const known = previous.currencies.find((currency) =>
    sameAsset(currency.asset, asset),
  );

  const viewed = known?.viewed ?? Amount.make(0n);

  return { asset, held: amount, viewed: viewed < amount ? viewed : amount };
};

const noticedDeposits = (
  previous: NoticedBalances,
  balances: ReadonlyArray<Balance>,
  now: DateTime.Utc,
) =>
  balances.flatMap(({ asset, amount }) => {
    const known = previous.currencies.find((currency) =>
      sameAsset(currency.asset, asset),
    );

    const increase = amount - (known?.held ?? 0n);

    return isPositiveAmount(increase)
      ? [
          new NoticedDeposit({
            id: `${asset.id}:${DateTime.formatIso(now)}`,
            asset,
            amount: increase,
            lastCheckedAt: previous.checkedAt,
            createdAt: now,
          }),
        ]
      : [];
  });

export const noticeHolding = (
  previous: Option.Option<NoticedBalances>,
  holding: Pick<Holding, "balances" | "profile">,
  now: DateTime.Utc,
): NoticedBalances => {
  const { address } = holding.profile;
  const balances = otherCurrencies(holding);

  return Option.match(
    Option.filter(previous, (noticed) => noticed.address === address),
    {
      onNone: () => ({
        address,
        checkedAt: now,
        currencies: balances.map(({ asset, amount }) => ({
          asset,
          held: amount,
          viewed: amount,
        })),
        deposits: [],
      }),
      onSome: (noticed) => ({
        address,
        checkedAt: now,
        currencies: balances.map((balance) =>
          noticedCurrency(noticed, balance),
        ),
        deposits: [
          ...noticedDeposits(noticed, balances, now),
          ...noticed.deposits,
        ].slice(0, keptDeposits),
      }),
    },
  );
};

export const viewBalances = (noticed: NoticedBalances): NoticedBalances => ({
  ...noticed,
  currencies: noticed.currencies.map((currency) => ({
    ...currency,
    viewed: currency.held,
  })),
});

export const hasUnviewedBalance = ({ currencies }: NoticedBalances) =>
  currencies.some(({ held, viewed }) => held > viewed);

interface RecordedArrival {
  readonly asset: Asset;
  readonly amount: Amount;
  readonly at: DateTime.Utc;
}

const recordedArrival = (
  entry: ActivityEntry,
): Option.Option<RecordedArrival> =>
  Match.valueTags(entry, {
    ReceivedActivity: ({ asset, amount, closedAt, createdAt }) =>
      Option.some({ asset, amount, at: closedAt ?? createdAt }),
    ClaimedLinkActivity: ({ asset, amount, createdAt }) =>
      Option.some({ asset, amount, at: createdAt }),
    DepositActivity: ({ asset, amount, createdAt }) =>
      Option.some({ asset, amount, at: createdAt }),
    SentActivity: ({ receipt }) =>
      Predicate.isTagged(receipt, "Refunded")
        ? Option.some({
            asset: receipt.asset,
            amount: receipt.amount,
            at: receipt.closedAt,
          })
        : Option.none(),
    AwaitingAcceptanceActivity: () => Option.none(),
    TakenBackActivity: () => Option.none(),
  });

const recordingLead = { minutes: 2 } as const;

const explains = (deposit: NoticedDeposit) => (arrival: RecordedArrival) =>
  sameAsset(arrival.asset, deposit.asset) &&
  DateTime.between(arrival.at, {
    minimum: DateTime.subtract(deposit.lastCheckedAt, recordingLead),
    maximum: deposit.createdAt,
  });

const newestFirst = Order.flip(
  Order.mapInput(DateTime.Order, (entry: ListedEntry) => entry.createdAt),
);

const unrecordedDeposits = (
  entries: ReadonlyArray<ActivityEntry>,
  deposits: ReadonlyArray<NoticedDeposit>,
) => {
  const unmatched = new Set(
    entries.flatMap((entry) => Option.toArray(recordedArrival(entry))),
  );

  return Arr.reverse(deposits).flatMap((deposit) => {
    const matched = [...unmatched].filter(explains(deposit));

    for (const arrival of matched) unmatched.delete(arrival);

    const amount = matched.reduce(
      (left, arrival) => left - arrival.amount,
      BigInt(deposit.amount),
    );

    return isPositiveAmount(amount)
      ? [new NoticedDeposit({ ...deposit, amount })]
      : [];
  });
};

export const withNoticedDeposits = (
  entries: ReadonlyArray<ActivityEntry>,
  deposits: ReadonlyArray<NoticedDeposit>,
  hasOlderEntries: boolean,
): ReadonlyArray<ListedEntry> => {
  const oldest = hasOlderEntries ? entries.at(-1) : undefined;

  const listed = unrecordedDeposits(entries, deposits).filter(
    ({ createdAt }) =>
      oldest === undefined ||
      DateTime.isGreaterThanOrEqualTo(createdAt, oldest.createdAt),
  );

  return Arr.sort([...listed, ...entries], newestFirst);
};
