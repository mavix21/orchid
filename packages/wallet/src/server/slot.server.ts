import { network } from "../record-network";
import { swaps } from "./tables.server";
import type { Transaction } from "./transaction.server";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import * as Schema from "effect/Schema";
import type { AccountAddress } from "../contract";

export const walletLock = (address: AccountAddress) =>
  sql`select pg_advisory_xact_lock(hashtextextended(${address}, 0))`;

export const pendingSwap = and(
  eq(swaps.network, network),
  isNotNull(swaps.hash),
  isNull(swaps.concludedAt),
);

export const swapInFlight = (
  tx: Pick<Transaction, "select">,
  wallet: AccountAddress,
) =>
  tx
    .select({ id: swaps.id })
    .from(swaps)
    .where(and(pendingSwap, eq(swaps.wallet, wallet)));

export class WalletInactive extends Schema.TaggedClass<WalletInactive>()(
  "WalletInactive",
  {},
) {}
