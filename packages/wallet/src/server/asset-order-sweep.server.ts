import { Database } from "@workspace/db";
import { and, eq, isNull, lte, sql } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import { StoreFailure } from "./Directory.server";
import {
  type AssetAuthorized,
  type AssetConcluded,
  type StoredAssetOrder,
} from "./asset-order-records.server";
import { inNetwork } from "./asset-order-links.server";
import {
  nextToCheck,
  notCheckedSince,
  stuckSince,
} from "./sweep-selection.server";
import { assetOrders } from "./tables.server";

export const receivesLink = sql`${assetOrders.order}::jsonb -> 'action' ->> '_tag' in ('ReceiveLink', 'ReceiveLinkExternal')`;

type Decode = (
  row: typeof assetOrders.$inferSelect,
) => Effect.Effect<StoredAssetOrder, StoreFailure>;

export const stuckAssetOrders = Effect.fn("AssetOrders.inFlight")(function* (
  runStartedAt: DateTime.Utc,
  signed: (
    row: typeof assetOrders.$inferSelect,
  ) => Effect.Effect<AssetAuthorized, StoreFailure>,
) {
  const db = yield* Database;
  const now = yield* DateTime.now;

  const stuck = and(
    inNetwork,
    eq(assetOrders.status, "authorized"),
    lte(assetOrders.expiresAt, stuckSince(now)),
    notCheckedSince(assetOrders.sweepCheckedAt, runStartedAt),
  );

  const rows = yield* db
    .update(assetOrders)
    .set({ sweepCheckedAt: DateTime.toDateUtc(now) })
    .where(nextToCheck(stuck, assetOrders.id, assetOrders.sweepCheckedAt))
    .returning();

  return yield* Effect.forEach(rows, signed);
});

export const receivedLinksToClean = Effect.fn(
  "AssetOrders.receivedLinksToClean",
)(function* (runStartedAt: DateTime.Utc, decode: Decode) {
  const db = yield* Database;
  const now = yield* DateTime.now;

  const stuck = and(
    inNetwork,
    eq(assetOrders.status, "settled"),
    isNull(assetOrders.linkCleanedAt),
    receivesLink,
    lte(assetOrders.concludedAt, stuckSince(now)),
    notCheckedSince(assetOrders.sweepCheckedAt, runStartedAt),
  );

  const rows = yield* db
    .update(assetOrders)
    .set({ sweepCheckedAt: DateTime.toDateUtc(now) })
    .where(
      nextToCheck(
        stuck,
        assetOrders.id,
        assetOrders.sweepCheckedAt,
        assetOrders.concludedAt,
      ),
    )
    .returning();

  return yield* Effect.forEach(rows, (row) =>
    Effect.flatMap(
      decode(row),
      (stored): Effect.Effect<AssetConcluded, StoreFailure> =>
        Predicate.isTagged(stored, "AssetConcluded")
          ? Effect.succeed(stored)
          : Effect.fail(
              new StoreFailure({
                cause: new Error("Settled asset order is not concluded"),
              }),
            ),
    ),
  );
});

export const pruneExpiredAssetOrderDrafts = Effect.fn(
  "AssetOrders.pruneExpiredDrafts",
)(function* () {
  const db = yield* Database;
  const now = yield* DateTime.now;

  yield* db
    .delete(assetOrders)
    .where(
      and(
        inNetwork,
        eq(assetOrders.status, "proposed"),
        lte(assetOrders.expiresAt, stuckSince(now)),
      ),
    );
});
