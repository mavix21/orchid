import * as Cause from "effect/Cause";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { type AccountAddress, baseAsset, nativeAsset } from "../contract";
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
import { rpcReadConcurrency } from "./settings.server";

export const depositFlow = Effect.gen(function* () {
  const chain = yield* Chain;
  const deposits = yield* Deposits;

  const budgetSpent = Effect.fn("Wallet.depositBudgetSpent")(function* (
    budgetEndsAt: DateTime.Utc,
  ) {
    const spent = DateTime.isGreaterThan(yield* DateTime.now, budgetEndsAt);

    if (spent)
      yield* Effect.logWarning("Deposit ingest stopped at its time budget");

    return spent;
  });

  const ingestFeed = Effect.fn("Wallet.ingestDepositFeed")(function* (
    budgetEndsAt: DateTime.Utc,
  ) {
    const feed = chain.depositFeed;
    let start = yield* chain.resumeDeposits(deposits.cursor(feed));

    while (true) {
      const page = yield* chain.assetEvents({
        asset: baseAsset,
        recipients: Option.none(),
        start,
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

      if (page.drained || (yield* budgetSpent(budgetEndsAt))) return;

      start = EventsStart.FromCursor({ cursor: page.position.cursor });
    }
  });

  const feedCheck = deposits.cursor(chain.depositFeed).pipe(
    Effect.map(
      Option.flatMap(({ ledger, closedAt }) =>
        Option.map(closedAt, (at): DepositCheck => ({
          ledger,
          closedAt: at,
        })),
      ),
    ),
  );

  const readNative = Effect.fn("Wallet.readNativeDeposits")(function* (
    addresses: ReadonlyArray<AccountAddress>,
    ledger: number,
    check: DepositCheck,
    budgetEndsAt: DateTime.Utc,
  ) {
    let start: EventsStart = EventsStart.FromLedger({ ledger });

    while (true) {
      const page = yield* chain.assetEvents({
        asset: nativeAsset,
        recipients: Option.some(addresses),
        start,
        limit: depositPageLimit,
      });

      const reached = page.drained
        ? page.position.ledger >= check.ledger
        : page.position.ledger > check.ledger;

      yield* deposits.store(
        page.events,
        reached
          ? Option.some(DepositAdvance.Wallets({ addresses, check }))
          : Option.none(),
      );

      if (yield* budgetSpent(budgetEndsAt)) return false;

      if (reached || page.drained) return reached;

      start = EventsStart.FromCursor({ cursor: page.position.cursor });
    }
  });

  const ingestNative = Effect.fn("Wallet.ingestNativeDeposits")(function* (
    check: DepositCheck,
    budgetEndsAt: DateTime.Utc,
  ) {
    const { oldestLedger, recentLedger } = yield* chain.depositWindow;

    while (true) {
      const behind = yield* deposits.checkedBefore(
        check.ledger,
        chain.recipientsPerRead,
      );

      if (behind.length === 0) return;

      const ledger = Math.min(
        ...behind.map((wallet) =>
          Option.match(wallet.ledger, {
            onNone: () => recentLedger,
            onSome: (checked) => Math.max(checked, oldestLedger),
          }),
        ),
      );

      const reached = yield* readNative(
        behind.map(({ address }) => address),
        ledger,
        check,
        budgetEndsAt,
      );

      if (!reached) return;
    }
  });

  const ingest = Effect.fn("Wallet.ingestDeposits")(function* () {
    const budgetEndsAt = DateTime.add(yield* DateTime.now, {
      seconds: depositTimeBudget,
    });

    yield* ingestFeed(budgetEndsAt);

    const check = yield* feedCheck;

    if (Option.isSome(check)) yield* ingestNative(check.value, budgetEndsAt);
  });

  const catchUp = Effect.fn("Wallet.catchUpDeposits")(function* (
    address: AccountAddress,
    movedLedger: number,
  ) {
    const now = yield* DateTime.now;

    const within = (seconds: number) => (check: DepositCheck) =>
      DateTime.toEpochMillis(now) - DateTime.toEpochMillis(check.closedAt) <=
      seconds * 1000;

    const walletCheck = yield* deposits.checked(address);

    if (
      Option.exists(
        walletCheck,
        (check) =>
          within(depositFreshness)(check) && check.ledger >= movedLedger,
      )
    )
      return;

    const recentCheck = Option.filter(walletCheck, within(depositCatchUpSpan));

    const ledger = Option.isSome(recentCheck)
      ? recentCheck.value.ledger
      : (yield* chain.depositWindow).recentLedger;

    const [pages, failures] = yield* Effect.partition(
      [baseAsset, nativeAsset],
      (asset) =>
        chain.assetEvents({
          asset,
          recipients: Option.some([address]),
          start: EventsStart.FromLedger({ ledger }),
          limit: depositCatchUpLimit,
        }),
      { concurrency: rpcReadConcurrency },
    );

    const checks = Option.all(
      pages.map(({ position, cursorClosedAt }) =>
        Option.map(cursorClosedAt, (closedAt): DepositCheck => ({
          ledger: position.ledger,
          closedAt,
        })),
      ),
    );

    const skipsLedgers =
      Option.isSome(walletCheck) && Option.isNone(recentCheck);

    yield* deposits.store(
      pages.flatMap(({ events }) => events),
      failures.length > 0 || skipsLedgers
        ? Option.none()
        : Option.map(checks, (reached) =>
            DepositAdvance.Wallets({
              addresses: [address],
              check: reached.reduce((earliest, check) =>
                check.ledger < earliest.ledger ? check : earliest,
              ),
            }),
          ),
    );

    if (failures[0] !== undefined) return yield* failures[0];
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
