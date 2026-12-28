import type { Database } from "@workspace/db";
import { and, eq, gte, isNotNull, isNull, sql } from "drizzle-orm";
import { unionAll } from "drizzle-orm/pg-core";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { network } from "../record-network";
import { inNetwork } from "./asset-order-links.server";
import type {
  SponsorshipCommitment,
  UnreleasedCommitment,
} from "./chain-sponsorship.server";
import {
  assetOrders,
  sponsorshipCommitments,
  swaps,
  transfers,
  wallets,
} from "./tables.server";

export const unrecordedAuthorizations = Effect.fn(
  "Sponsorships.unrecordedAuthorizations",
)(function* (
  executor: Pick<Database["Service"], "select">,
  expiringFrom: Date,
  commitmentOf: (envelope: string) => SponsorshipCommitment,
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
          gte(wallets.attemptExpiresAt, expiringFrom),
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
          gte(transfers.expiresAt, expiringFrom),
        ),
      ),
    executor
      .select({
        id: sql<string>`${swaps.hash}`.as("id"),
        envelope: sql<string>`${swaps.envelope}`.as("envelope"),
        expiresAt: sql<Date>`${swaps.expiresAt}`
          .mapWith(swaps.expiresAt)
          .as("expiresAt"),
      })
      .from(swaps)
      .where(
        and(
          eq(swaps.network, network),
          isNotNull(swaps.hash),
          gte(swaps.expiresAt, expiringFrom),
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
          gte(assetOrders.expiresAt, expiringFrom),
        ),
      ),
    executor
      .select({
        id: sql<string>`${assetOrders.linkCleanupEnvelope}`.as("id"),
        envelope: sql<string>`${assetOrders.linkCleanupEnvelope}`.as(
          "envelope",
        ),
        expiresAt: sql<Date>`${assetOrders.linkCleanupExpiresAt}`
          .mapWith(assetOrders.linkCleanupExpiresAt)
          .as("expiresAt"),
      })
      .from(assetOrders)
      .where(
        and(inNetwork, gte(assetOrders.linkCleanupExpiresAt, expiringFrom)),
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

  return rows.map(({ id, envelope, expiresAt }): UnreleasedCommitment => ({
    ...commitmentOf(envelope),
    id,
    expiresAt: DateTime.makeUnsafe(expiresAt),
    opens: Option.none(),
  }));
});
