import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type { AccountAddress } from "../contract";
import {
  depositCatchUpLimit,
  depositCatchUpSpan,
  depositFreshness,
  depositPageLimit,
  depositTimeBudget,
} from "../policy";
import { Chain } from "./Chain.server";
import { EventsStart } from "./chain-deposits.server";
import { type DepositCheck, DepositAdvance, Deposits } from "./Deposits.server";

export const depositFlow = Effect.gen(function* () {
  const chain = yield* Chain;
  const deposits = yield* Deposits;

  const ingest = Effect.fn("Wallet.ingestDeposits")(function* () {
    const budgetEndsAt = DateTime.add(yield* DateTime.now, {
      seconds: depositTimeBudget,
    });

    const feed = chain.depositFeed;
    let start = yield* chain.resumeDeposits(deposits.cursor(feed));

    while (true) {
      const page = yield* chain.assetEvents({
        start,
        wallet: Option.none(),
        limit: depositPageLimit,
      });

      yield* deposits.store(
        page.events,
        Option.some(
          DepositAdvance.Feed({
            cursor: { ...page.position, feed, closedAt: page.cursorClosedAt },
          }),
        ),
      );

      if (page.drained) return;

      if (DateTime.isGreaterThan(yield* DateTime.now, budgetEndsAt)) {
        yield* Effect.logWarning("Deposit ingest stopped at its time budget");

        return;
      }

      start = EventsStart.FromCursor({ cursor: page.position.cursor });
    }
  });

  const catchUp = Effect.fn("Wallet.catchUpDeposits")(function* (
    address: AccountAddress,
    movedLedger: number,
  ) {
    const now = yield* DateTime.now;

    const within = (seconds: number) => (check: DepositCheck) =>
      DateTime.toEpochMillis(now) - DateTime.toEpochMillis(check.closedAt) <=
      seconds * 1000;

    const current = (check: DepositCheck) =>
      within(depositFreshness)(check) && check.ledger >= movedLedger;

    const walletCheck = yield* deposits.checked(address);

    if (Option.exists(walletCheck, current)) return;

    const feedCheck = Option.flatMap(
      yield* deposits.cursor(chain.depositFeed),
      ({ ledger, closedAt }) =>
        Option.map(closedAt, (at): DepositCheck => ({ ledger, closedAt: at })),
    );

    if (Option.exists(feedCheck, current)) return;

    const recentLedgers = [walletCheck, feedCheck]
      .flatMap((check) =>
        Option.toArray(Option.filter(check, within(depositCatchUpSpan))),
      )
      .map((check) => check.ledger);

    const scannedLedger =
      recentLedgers.length === 0
        ? Option.none<number>()
        : Option.some(Math.max(...recentLedgers));

    const page = yield* chain.assetEvents({
      start: yield* chain.catchUpDeposits(scannedLedger),
      wallet: Option.some(address),
      limit: depositCatchUpLimit,
    });

    yield* deposits.store(
      page.events,
      Option.map(page.cursorClosedAt, (closedAt) =>
        DepositAdvance.Wallet({
          address,
          check: { ledger: page.position.ledger, closedAt },
        }),
      ),
    );
  });

  return {
    ingest,
    catchUp: (address: AccountAddress, movedLedger: number) =>
      catchUp(address, movedLedger).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("Deposit catch-up failed", Cause.pretty(cause)),
        ),
      ),
  };
});
