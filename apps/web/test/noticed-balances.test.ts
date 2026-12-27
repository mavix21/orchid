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
  viewBalances,
  withNoticedDeposits,
} from "../src/portfolio/noticed-balances";

const profileOf = (username: string) =>
  new Profile({
    username: Schema.decodeSync(Username)(username),
    address: Schema.decodeSync(AccountAddress)(Keypair.random().publicKey()),
  });

const holder = profileOf("mariarojas");

const minute = (minutes: number) => DateTime.makeUnsafe(minutes * 60_000);

const readFrom = (started: number, answered = started) => ({
  startedAt: minute(started),
  answeredAt: minute(answered),
});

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
  read: ReturnType<typeof readFrom>,
) => noticeHolding(Option.some(previous), holding(dollars, lumens), [], read);

const firstNotice = noticeHolding(
  Option.none(),
  holding(9n, 7n),
  [],
  readFrom(0),
);

it("a new balance of another currency stays unviewed until it is viewed", () => {
  const moreDollars = noticing(firstNotice, 20n, 7n, readFrom(10));
  const arrived = noticing(moreDollars, 20n, 12n, readFrom(20));
  const outdatedRead = noticing(arrived, 20n, 7n, readFrom(15));
  const readAgain = noticing(outdatedRead, 20n, 12n, readFrom(30));
  const viewedOutdated = viewBalances(readAgain, holding(20n, 7n));
  const viewed = viewBalances(viewedOutdated, holding(20n, 12n));
  const spent = noticing(viewed, 20n, 2n, readFrom(40));
  const arrivedAfterSpending = noticing(spent, 20n, 5n, readFrom(50));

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
  const received = receivedAt(12);

  const first = noticeHolding(
    Option.none(),
    holding(9n, 5n),
    [alreadyHeld],
    readFrom(10),
  );

  const partlyRecorded = noticing(first, 9n, 13n, readFrom(11, 13));
  const unrecorded = noticing(partlyRecorded, 9n, 15n, readFrom(14));

  const [latest, earlier, ...recorded] = withNoticedDeposits(
    [received, alreadyHeld],
    unrecorded,
    false,
  );

  expect([latest, earlier]).toMatchObject([
    { asset: nativeAsset, amount: 2n, createdAt: minute(14) },
    { asset: nativeAsset, amount: 3n, createdAt: minute(13) },
  ]);
  expect(recorded).toEqual([received, alreadyHeld]);
});
