import { Database } from "@workspace/db";
import { and, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { EffectPgDatabase } from "drizzle-orm/effect-postgres";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import {
  AssetOrder,
  type AssetOrderId,
  type UnclaimedFundsId,
  SlotOccupied,
} from "../contract";
import { approvalMargin, sweepBatchSize } from "../policy";
import { network } from "../record-network";
import { LinkCleanup, type Sealed } from "./Chain.server";
import { StoreFailure } from "./Directory.server";
import {
  type AssetProposed,
  type StoredAssetOrder,
  type StoredOrder,
  StoredExternalOrder,
} from "./asset-order-records.server";
import type { Admission } from "./Sponsorships.server";
import type { Transaction } from "./transaction.server";
import { walletLock } from "./slot.server";
import { assetOrders, transfers, usernames, wallets } from "./tables.server";

type Decode = (
  row: typeof assetOrders.$inferSelect,
) => Effect.Effect<StoredAssetOrder, StoreFailure>;

export const inNetwork = eq(assetOrders.network, network);

export const ordersOnUnclaimedFunds = Effect.fn("AssetOrders.onUnclaimedFunds")(
  function* (unclaimedFunds: UnclaimedFundsId, decode: Decode) {
    const db = yield* Database;

    const rows = yield* db
      .select()
      .from(assetOrders)
      .where(
        and(
          inNetwork,
          eq(assetOrders.balanceId, unclaimedFunds),
          inArray(assetOrders.status, ["authorized", "settled"]),
        ),
      )
      .orderBy(desc(assetOrders.createdAt))
      .limit(sweepBatchSize * 4);

    return yield* Effect.forEach(rows, decode);
  },
);

export const linkCleanup = Effect.fn("AssetOrders.linkCleanup")(function* (
  id: AssetOrderId,
) {
  const db = yield* Database;

  const [order] = yield* db
    .select({
      envelope: assetOrders.linkCleanupEnvelope,
      expiresAt: assetOrders.linkCleanupExpiresAt,
    })
    .from(assetOrders)
    .where(and(inNetwork, eq(assetOrders.id, id)));

  return order?.envelope && order.expiresAt
    ? Option.some(
        new LinkCleanup({
          envelope: order.envelope,
          expiresAt: DateTime.makeUnsafe(order.expiresAt),
        }),
      )
    : Option.none();
});

export const authorizeLinkCleanup = Effect.fn(
  "AssetOrders.authorizeLinkCleanup",
)(function* (
  id: AssetOrderId,
  expired: Option.Option<LinkCleanup>,
  cleanup: LinkCleanup,
  admit: Admission,
) {
  const db = yield* Database;

  const authorized = yield* db.transaction((tx) =>
    Effect.gen(function* () {
      const written = yield* tx
        .update(assetOrders)
        .set({
          linkCleanupEnvelope: cleanup.envelope,
          linkCleanupExpiresAt: DateTime.toDateUtc(cleanup.expiresAt),
        })
        .where(
          and(
            inNetwork,
            eq(assetOrders.id, id),
            Option.match(expired, {
              onNone: () => isNull(assetOrders.linkCleanupEnvelope),
              onSome: ({ envelope }) =>
                eq(assetOrders.linkCleanupEnvelope, envelope),
            }),
          ),
        )
        .returning({ id: assetOrders.id });

      if (!written[0]) return false;

      yield* admit(tx, "protected");

      return true;
    }),
  );

  if (authorized) return cleanup;

  const winner = yield* linkCleanup(id);

  if (Option.isNone(winner))
    return yield* new StoreFailure({
      cause: new Error("Link cleanup authorization disappeared"),
    });

  return winner.value;
});

export const linkCleaned = Effect.fn("AssetOrders.linkCleaned")(function* (
  id: AssetOrderId,
) {
  const db = yield* Database;
  const now = yield* DateTime.now;

  yield* db
    .update(assetOrders)
    .set({ linkCleanedAt: DateTime.toDateUtc(now) })
    .where(
      and(inNetwork, eq(assetOrders.id, id), isNull(assetOrders.linkCleanedAt)),
    );
});

export const commitAuthorization = (
  tx: Transaction,
  proposed: AssetProposed,
  sealed: Sealed,
  decode: Decode,
  admit: Admission,
) =>
  Effect.gen(function* () {
    const { id, action } = proposed.order;

    const commitAt = yield* Clock.currentTimeMillis;

    const written = yield* tx
      .update(assetOrders)
      .set({
        status: "authorized",
        envelope: sealed.envelope,
        hash: sealed.hash,
      })
      .where(
        and(
          inNetwork,
          eq(assetOrders.id, id),
          eq(assetOrders.status, "proposed"),
          eq(assetOrders.envelope, proposed.request.envelope),
          gt(
            assetOrders.expiresAt,
            DateTime.toDateUtc(
              DateTime.makeUnsafe(commitAt + approvalMargin * 1000),
            ),
          ),
        ),
      )
      .returning();

    if (written[0]) {
      yield* admit(
        tx,
        Predicate.isTagged(action, "OpenTrustline") ? "optional" : "protected",
      );

      return yield* decode(written[0]);
    }

    const fresh = yield* tx
      .select()
      .from(assetOrders)
      .where(and(inNetwork, eq(assetOrders.id, id)));

    if (!fresh[0])
      return yield* new StoreFailure({
        cause: new Error("Asset order disappeared"),
      });

    return yield* decode(fresh[0]);
  });

export const authorizeExternalOrder = (
  proposed: AssetProposed,
  sealed: Sealed,
  decode: Decode,
  admit: Admission,
) =>
  Effect.gen(function* () {
    const db = yield* Database;

    if (!(proposed.order instanceof StoredExternalOrder))
      return yield* new StoreFailure({
        cause: new Error("External authorization requires an external order"),
      });

    const { id, action } = proposed.order;

    return yield* db.transaction((tx) =>
      Effect.gen(function* () {
        yield* tx.execute(walletLock(action.link));

        const held = yield* tx
          .select({ id: assetOrders.id })
          .from(assetOrders)
          .where(
            and(
              inNetwork,
              eq(assetOrders.balanceId, action.unclaimedFunds),
              eq(assetOrders.status, "authorized"),
            ),
          );

        if (held.some((row) => row.id !== id)) return new SlotOccupied();

        return yield* commitAuthorization(tx, proposed, sealed, decode, admit);
      }),
    );
  });

export const openedWallet = (order: StoredOrder) =>
  order instanceof AssetOrder && Predicate.isTagged(order.action, "ReceiveLink")
    ? sql`exists (
        select 1 from ${wallets}
        where ${wallets.address} = ${order.wallet}
          and ${wallets.network} = ${network}
          and ${wallets.status} = 'opening'
      ) and not exists (
        select 1 from ${usernames}
        where ${usernames.address} = ${order.wallet}
      )`
    : false;

export const closeUnclaimedFunds = (
  db: Pick<EffectPgDatabase, "update">,
  unclaimedFunds: UnclaimedFundsId,
  now: DateTime.Utc,
) =>
  db
    .update(transfers)
    .set({ balanceClosedAt: DateTime.toDateUtc(now) })
    .where(
      and(
        eq(transfers.network, network),
        eq(transfers.balanceId, unclaimedFunds),
        inArray(transfers.status, ["authorized", "settled"]),
        isNull(transfers.balanceClosedAt),
      ),
    )
    .pipe(Effect.asVoid);
