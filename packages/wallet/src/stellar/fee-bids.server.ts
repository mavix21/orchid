import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { baseFee } from "./network";
import type { StellarRpc } from "./ledger.server";

export const StroopsPerOperation = Schema.BigIntFromString.check(
  Schema.isGreaterThanOrEqualToBigInt(BigInt(baseFee)),
).pipe(Schema.brand("StroopsPerOperation"));

export type StroopsPerOperation = typeof StroopsPerOperation.Type;

const stroopsPerOperation = Schema.decodeSync(StroopsPerOperation);

export const FeeCeiling = Context.Reference<StroopsPerOperation>(
  "@workspace/wallet/stellar/FeeCeiling",
  { defaultValue: () => stroopsPerOperation("10000") },
);

const fallbackBid = stroopsPerOperation("1000");

const statisticsFreshness = Duration.seconds(30);

const statisticsTimeout = Duration.seconds(2);

const LedgerSequence = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 0xffffffff }),
);

const FeeStatistics = Schema.Struct({
  inclusionFee: Schema.Struct({ p90: StroopsPerOperation }),
  latestLedger: LedgerSequence,
});

let isolateStatistics:
  | {
      readonly rpcUrl: string;
      readonly readAt: number;
      readonly latestLedger: number;
      readonly recentFee: StroopsPerOperation;
    }
  | undefined;

const isolateReading = (rpcUrl: string) =>
  isolateStatistics?.rpcUrl === rpcUrl ? isolateStatistics : undefined;

export const feeBids = (rpc: StellarRpc, rpcUrl: string) =>
  Effect.map(FeeCeiling, (ceiling) => {
    const recentFee = Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;

      const previous = isolateReading(rpcUrl);

      if (
        previous &&
        now - previous.readAt < Duration.toMillis(statisticsFreshness)
      )
        return previous.recentFee;

      const { inclusionFee, latestLedger } = yield* rpc
        .call("getFeeStats", {}, FeeStatistics)
        .pipe(Effect.timeout(statisticsTimeout));

      if (previous && latestLedger <= previous.latestLedger)
        return yield* Effect.fail(
          new Error("Stellar RPC ledger has not advanced"),
        );

      const concurrent = isolateReading(rpcUrl);

      if (concurrent && concurrent.latestLedger > latestLedger)
        return concurrent.recentFee;

      isolateStatistics = {
        rpcUrl,
        readAt: now,
        latestLedger,
        recentFee: inclusionFee.p90,
      };

      return inclusionFee.p90;
    });

    return recentFee.pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("Stellar fee statistics are unusable", cause).pipe(
          Effect.as(fallbackBid),
        ),
      ),
      Effect.map((fee) => (fee < ceiling ? fee : ceiling)),
    );
  });
