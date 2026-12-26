import type { Database } from "@workspace/db";
import { and, eq, gt, isNotNull, isNull, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { network } from "../record-network";
import { inNetwork } from "./asset-order-links.server";
import {
  assetOrders,
  sponsorshipCommitments,
  transfers,
  wallets,
} from "./tables.server";

export const unrecordedAuthorizations = Effect.fn(
  "Sponsorships.unrecordedAuthorizations",
)(function* (
  executor: Pick<Database["Service"], "select">,
  expiringAfter: Date,
) {
  const authorizations = unionAll(
    executor
      .select({
        id: sql<string>`${wallets.attemptHash}`.as("id"),
        envelope: sql<string>`${wallets.attemptEnvelope}`.as("envelope"),
        expiresAt: sql<Date>`${wallets.attemptExpiresAt}`
          .mapWith(wallets.attemptExpiresAt)
          .as("expiresAt"),
      })
      .from(wallets)
      .where(
        and(
          eq(wallets.network, network),
          isNotNull(wallets.attemptHash),
          gt(wallets.attemptExpiresAt, expiringAfter),
        ),
      ),
    executor
      .select({
        id: sql<string>`${transfers.hash}`.as("id"),
        envelope: sql<string>`${transfers.envelope}`.as("envelope"),
        expiresAt: sql<Date>`${transfers.expiresAt}`
          .mapWith(transfers.expiresAt)
          .as("expiresAt"),
      })
      .from(transfers)
      .where(
        and(
          eq(transfers.network, network),
          isNotNull(transfers.hash),
          gt(transfers.expiresAt, expiringAfter),
        ),
      ),
    executor
      .select({
        id: sql<string>`${assetOrders.hash}`.as("id"),
        envelope: sql<string>`${assetOrders.envelope}`.as("envelope"),
        expiresAt: sql<Date>`${assetOrders.expiresAt}`
          .mapWith(assetOrders.expiresAt)
          .as("expiresAt"),
      })
      .from(assetOrders)
      .where(
        and(
          inNetwork,
          isNotNull(assetOrders.hash),
          gt(assetOrders.expiresAt, expiringAfter),
        ),
      ),
    executor
      .select({
        id: sql<string>`${assetOrders.id}::text`.as("id"),
        envelope: sql<string>`${assetOrders.linkCleanupEnvelope}`.as(
          "envelope",
        ),
        expiresAt: sql<Date>`${assetOrders.linkCleanupExpiresAt}`
          .mapWith(assetOrders.linkCleanupExpiresAt)
          .as("expiresAt"),
      })
      .from(assetOrders)
      .where(
        and(inNetwork, gt(assetOrders.linkCleanupExpiresAt, expiringAfter)),
      ),
  ).as("authorizations");

  const rows = yield* executor
    .select({
      id: authorizations.id,
      envelope: authorizations.envelope,
      expiresAt: authorizations.expiresAt,
    })
    .from(authorizations)
    .leftJoin(
      sponsorshipCommitments,
      and(
        eq(sponsorshipCommitments.network, network),
        eq(sponsorshipCommitments.hash, authorizations.id),
      ),
    )
    .where(isNull(sponsorshipCommitments.hash));

  return rows.map(({ expiresAt, ...row }) => ({
    ...row,
    expiresAt: DateTime.makeUnsafe(expiresAt),
  }));
});
