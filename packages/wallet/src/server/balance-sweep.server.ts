import { Database } from "@workspace/db";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { UnclaimedFundsId } from "../contract";
import { network } from "../record-network";
import { nextToCheck } from "./sweep-selection.server";
import { transfers } from "./tables.server";

export const unclaimedFundsToCheck = Effect.gen(function* () {
  const db = yield* Database;
  const now = yield* DateTime.now;

  const outstanding = and(
    eq(transfers.network, network),
    eq(transfers.status, "settled"),
    isNotNull(transfers.balanceId),
    isNull(transfers.balanceClosedAt),
  );

  const rows = yield* db
    .update(transfers)
    .set({ sweepCheckedAt: DateTime.toDateUtc(now) })
    .where(nextToCheck(outstanding, transfers.id, transfers.sweepCheckedAt))
    .returning({ unclaimedFunds: transfers.balanceId });

  return rows.flatMap((row) =>
    row.unclaimedFunds
      ? [Schema.decodeSync(UnclaimedFundsId)(row.unclaimedFunds)]
      : [],
  );
});
