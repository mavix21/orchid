import { Keypair } from "@stellar/stellar-sdk";
import {
  AccountAddress,
  Amount,
  Balance,
  Profile,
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
  readAt: DateTime.Utc,
) => noticeHolding(Option.some(previous), holding(dollars, lumens), readAt);

const firstNotice = noticeHolding(Option.none(), holding(9n, 7n), minute(0));

it("a new balance of another currency stays unviewed until it is viewed", () => {
  const moreDollars = noticing(firstNotice, 20n, 7n, minute(10));
  const arrived = noticing(moreDollars, 20n, 12n, minute(20));
  const outdatedRead = noticing(arrived, 20n, 7n, minute(15));
  const readAgain = noticing(outdatedRead, 20n, 12n, minute(30));
  const viewedOutdated = viewBalances(readAgain, holding(20n, 7n));
  const viewed = viewBalances(viewedOutdated, holding(20n, 12n));
  const spent = noticing(viewed, 20n, 2n, minute(40));
  const arrivedAfterSpending = noticing(spent, 20n, 5n, minute(50));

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
});
