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
  arrivalsBeforeFirstCheck: Schema.Array(Schema.String),
});

export type NoticedBalances = typeof NoticedBalances.Type;

export type NoticedDeposits = Pick<
  NoticedBalances,
  "deposits" | "arrivalsBeforeFirstCheck"
>;

const keptDeposits = 20;

const isPositiveAmount = Schema.is(PositiveAmount);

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

const noticedDeposits = (
  previous: NoticedBalances,
  balances: ReadonlyArray<Balance>,
  readAt: DateTime.Utc,
) =>
  balances.flatMap(({ asset, amount }) => {
    const increase = amount - knownCurrency(previous, asset).held;

    return isPositiveAmount(increase)
      ? [
          new NoticedDeposit({
            id: `${asset.id}:${DateTime.formatIso(readAt)}`,
            asset,
            amount: increase,
            lastCheckedAt: previous.checkedAt,
            createdAt: readAt,
          }),
        ]
      : [];
  });

export const noticeHolding = (
  previous: Option.Option<NoticedBalances>,
  holding: Pick<Holding, "balances" | "profile">,
  entries: ReadonlyArray<ActivityEntry>,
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
        deposits: [],
        arrivalsBeforeFirstCheck: entries
          .flatMap((entry) => Option.toArray(recordedArrival(entry)))
          .map(({ id }) => id),
      }),
      onSome: (noticed) =>
        DateTime.isLessThan(readAt, noticed.checkedAt)
          ? noticed
          : {
              ...noticed,
              checkedAt: readAt,
              currencies: balances.map((balance) =>
                noticedCurrency(noticed, balance),
              ),
              deposits: [
                ...noticedDeposits(noticed, balances, readAt),
                ...noticed.deposits,
              ].slice(0, keptDeposits),
            },
    },
  );
};

const viewedCurrency =
  (shown: ReadonlyArray<Balance>) =>
  (currency: NoticedCurrency): NoticedCurrency => {
    const amount =
      shown.find(({ asset }) => sameAsset(asset, currency.asset))?.amount ??
      currency.viewed;

    const newlyViewed = amount < currency.held ? amount : currency.held;

    return {
      ...currency,
      viewed: newlyViewed > currency.viewed ? newlyViewed : currency.viewed,
    };
  };

export const viewHolding = (
  noticed: NoticedBalances,
  { balances, profile }: Pick<Holding, "balances" | "profile">,
): NoticedBalances =>
  noticed.address === profile.address
    ? {
        ...noticed,
        currencies: noticed.currencies.map(viewedCurrency(balances)),
      }
    : noticed;

export const hasUnviewedBalance = ({ currencies }: NoticedBalances) =>
  currencies.some(({ held, viewed }) => held > viewed);

interface RecordedArrival {
  readonly id: string;
  readonly asset: Asset;
  readonly amount: Amount;
  readonly at: DateTime.Utc;
}

const recordedArrival = (
  entry: ActivityEntry,
): Option.Option<RecordedArrival> =>
  Match.valueTags(entry, {
    ReceivedActivity: ({ id, asset, amount, closedAt, createdAt }) =>
      Option.some({ id, asset, amount, at: closedAt ?? createdAt }),
    ClaimedLinkActivity: ({ id, asset, amount, createdAt }) =>
      Option.some({ id, asset, amount, at: createdAt }),
    DepositActivity: ({ id, asset, amount, createdAt }) =>
      Option.some({ id, asset, amount, at: createdAt }),
    SentActivity: ({ id, receipt }) =>
      Predicate.isTagged(receipt, "Refunded")
        ? Option.some({
            id,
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
  { deposits, arrivalsBeforeFirstCheck }: NoticedDeposits,
) => {
  const unmatched = new Set(
    entries
      .flatMap((entry) => Option.toArray(recordedArrival(entry)))
      .filter(({ id }) => !arrivalsBeforeFirstCheck.includes(id)),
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
  noticed: NoticedDeposits,
  hasOlderEntries: boolean,
): ReadonlyArray<ListedEntry> => {
  const oldest = hasOlderEntries ? entries.at(-1) : undefined;

  const listed = unrecordedDeposits(entries, noticed).filter(
    ({ createdAt }) =>
      oldest === undefined ||
      DateTime.isGreaterThanOrEqualTo(createdAt, oldest.createdAt),
  );

  return Arr.sort([...listed, ...entries], newestFirst);
};
