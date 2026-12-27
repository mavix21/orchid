import { Keypair } from "@stellar/stellar-sdk";
import {
  AccountAddress,
  Amount,
  Balance,
  Profile,
  PositiveAmount,
  ReceivedActivity,
  TransferId,
  Username,
  baseAsset,
  nativeAsset,
} from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import {
  type NoticedBalances,
  hasUnviewedBalance,
  noticeHolding,
  viewHolding,
  withNoticedDeposits,
} from "../src/portfolio/noticed-balances";

const profileOf = (username: string) =>
  new Profile({
    username: Schema.decodeSync(Username)(username),
    address: Schema.decodeSync(AccountAddress)(Keypair.random().publicKey()),
  });

const holder = profileOf("mariarojas");

const minute = (minutes: number) => DateTime.makeUnsafe(minutes * 60_000);

const holding = (dollars: bigint, lumens: bigint) => ({
  profile: holder,
  balances: [
    new Balance({ asset: baseAsset, amount: Amount.make(dollars) }),
    new Balance({ asset: nativeAsset, amount: Amount.make(lumens) }),
  ],
});

const noticing = (
  previous: NoticedBalances,
  dollars: bigint,
  lumens: bigint,
  at: number,
) =>
  noticeHolding(
    Option.some(previous),
    holding(dollars, lumens),
    [],
    minute(at),
  );

const firstNotice = noticeHolding(
  Option.none(),
  holding(9n, 7n),
  [],
  minute(0),
);

it("a new balance of another currency stays unviewed until it is viewed", () => {
  const moreDollars = noticing(firstNotice, 20n, 7n, 10);
  const arrived = noticing(moreDollars, 20n, 12n, 20);
  const outdatedRead = noticing(arrived, 20n, 7n, 15);
  const readAgain = noticing(outdatedRead, 20n, 12n, 30);
  const viewedOutdated = viewHolding(readAgain, holding(20n, 7n));
  const viewed = viewHolding(viewedOutdated, holding(20n, 12n));
  const spent = noticing(viewed, 20n, 2n, 40);
  const arrivedAfterSpending = noticing(spent, 20n, 5n, 50);

  expect(
    [
      firstNotice,
      moreDollars,
      arrived,
      outdatedRead,
      readAgain,
      viewedOutdated,
      viewed,
      spent,
      arrivedAfterSpending,
    ].map(hasUnviewedBalance),
  ).toEqual([false, false, true, true, true, true, false, false, true]);

  expect(readAgain.deposits).toHaveLength(1);
});

it("activity lists only the part of a rise that no recorded payment explains", () => {
  const receivedAt = (minutes: number) =>
    new ReceivedActivity({
      id: Schema.decodeSync(TransferId)(crypto.randomUUID()),
      createdAt: minute(minutes),
      from: profileOf("lucho"),
      asset: nativeAsset,
      amount: PositiveAmount.make(5n),
    });

  const alreadyHeld = receivedAt(9);
  const received = receivedAt(11);

  const first = noticeHolding(
    Option.none(),
    holding(9n, 5n),
    [alreadyHeld],
    minute(10),
  );

  const partlyRecorded = noticing(first, 9n, 13n, 12);
  const unrecorded = noticing(partlyRecorded, 9n, 15n, 13);

  const [latest, earlier, ...recorded] = withNoticedDeposits(
    [received, alreadyHeld],
    unrecorded,
    false,
  );

  expect([latest, earlier]).toMatchObject([
    { asset: nativeAsset, amount: 2n, createdAt: minute(13) },
    { asset: nativeAsset, amount: 3n, createdAt: minute(12) },
  ]);
  expect(recorded).toEqual([received, alreadyHeld]);
});
