import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const wallets = pgTable("wallets", {
  address: text().primaryKey(),
  status: text({ enum: ["opening", "active", "recovered"] }).notNull(),
  version: integer().notNull().default(0),
  network: text().notNull(),
  attemptEnvelope: text(),
  attemptHash: text(),
  attemptExpiresAt: timestamp({ withTimezone: true }),
  sweepCheckedAt: timestamp({ withTimezone: true }),
  depositCheckLedger: integer(),
  depositCheckClosedAt: timestamp({ withTimezone: true }),
  openedAt: timestamp({ withTimezone: true }),
});

export const usernames = pgTable("usernames", {
  username: text().primaryKey(),
  address: text()
    .notNull()
    .unique()
    .references(() => wallets.address),
  boundAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  signUpRoute: text({ enum: ["ordinary", "paymentLink"] }),
});

export const transfers = pgTable(
  "transfers",
  {
    id: uuid().primaryKey(),
    sender: text()
      .notNull()
      .references(() => wallets.address),
    recipient: text(),
    destination: text().notNull(),
    order: text().notNull(),
    resolvedRecipient: text().notNull(),
    amount: bigint({ mode: "bigint" }).notNull(),
    network: text().notNull(),
    status: text({
      enum: ["proposed", "authorized", "settled", "failed"],
    }).notNull(),
    envelope: text().notNull(),
    hash: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    failure: text({ enum: ["expired", "rejected"] }),
    concludedAt: timestamp({ withTimezone: true }),
    sweepCheckedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),

    balanceId: text(),
    claimableKind: text({ enum: ["username", "paymentLink"] }),
    balanceClosedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("transfers_one_in_flight")
      .on(table.sender, table.network)
      .where(sql`${table.status} = 'authorized'`),
    index("transfers_open_balances")
      .on(table.balanceId)
      .where(
        sql`${table.balanceId} is not null and ${table.balanceClosedAt} is null`,
      ),
    index("transfers_hash").on(table.hash),
    check("transfers_positive_amount", sql`${table.amount} > 0`),
    check(
      "transfers_signed_has_hash",
      sql`${table.status} = 'proposed' or ${table.hash} is not null`,
    ),
  ],
);

export const swaps = pgTable(
  "swaps",
  {
    id: text().primaryKey(),
    wallet: text()
      .notNull()
      .references(() => wallets.address),
    network: text().notNull(),
    terms: text().notNull(),
    draft: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    envelope: text(),
    hash: text(),
    spent: bigint({ mode: "bigint" }),
    received: bigint({ mode: "bigint" }),
    failure: text({
      enum: ["expired", "rejected", "belowMinimum", "aboveMaximum"],
    }),
    concludedAt: timestamp({ withTimezone: true }),
    sweepCheckedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("swaps_draft").on(table.network, table.draft),
    uniqueIndex("swaps_one_in_flight")
      .on(table.wallet, table.network)
      .where(sql`${table.hash} is not null and ${table.concludedAt} is null`),
  ],
);

export const assetOrders = pgTable(
  "asset_orders",
  {
    id: uuid().primaryKey(),
    wallet: text().references(() => wallets.address),
    order: text().notNull(),

    opens: text(),
    balanceId: text(),
    openedWallet: boolean().notNull().default(false),
    network: text().notNull(),
    status: text({
      enum: ["proposed", "authorized", "settled", "failed"],
    }).notNull(),
    envelope: text().notNull(),
    hash: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    failure: text({ enum: ["expired", "rejected"] }),
    concludedAt: timestamp({ withTimezone: true }),
    sweepCheckedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    linkCleanupEnvelope: text(),
    linkCleanupExpiresAt: timestamp({ withTimezone: true }),
    linkCleanedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("asset_orders_one_in_flight")
      .on(table.wallet, table.network)
      .where(
        sql`${table.status} = 'authorized' and ${table.wallet} is not null`,
      ),
    index("asset_orders_hash").on(table.hash),
    check(
      "asset_orders_signed_has_hash",
      sql`${table.status} = 'proposed' or ${table.hash} is not null`,
    ),
  ],
);

export const trustlines = pgTable(
  "trustlines",
  {
    address: text()
      .notNull()
      .references(() => wallets.address),
    network: text().notNull(),
    code: text().notNull(),
    issuer: text().notNull(),
    openedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.address, table.network, table.code, table.issuer],
    }),
  ],
);

export const deposits = pgTable(
  "deposits",
  {
    id: uuid().primaryKey().defaultRandom(),
    network: text().notNull(),
    eventId: text().notNull(),
    wallet: text()
      .notNull()
      .references(() => wallets.address),
    code: text().notNull(),
    issuer: text(),
    amount: bigint({ mode: "bigint" }).notNull(),
    sender: text().notNull(),
    hash: text().notNull(),
    closedAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    uniqueIndex("deposits_event").on(table.network, table.eventId),
    index("deposits_wallet_closed").on(table.wallet, table.closedAt),
    check("deposits_positive_amount", sql`${table.amount} > 0`),
  ],
);

export const depositCursors = pgTable(
  "deposit_cursors",
  {
    network: text().notNull(),
    contractId: text().notNull(),
    cursor: text().notNull(),
    ledger: integer().notNull(),
    closedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    primaryKey({
      columns: [table.network, table.contractId],
    }),
  ],
);

export const backups = pgTable("backups", {
  credentialId: text().primaryKey(),
  address: text().notNull(),
  publicKey: text().notNull(),
  algorithm: text({ enum: ["ES256", "RS256"] }).notNull(),
  counter: bigint({ mode: "number" }).notNull(),
  iv: text().notNull(),
  ciphertext: text().notNull(),
  enrolledAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const passkeyChallenges = pgTable("passkey_challenges", {
  challenge: text().primaryKey(),
  purpose: text({
    enum: ["enrollment", "restore", "session", "consent"],
  }).notNull(),
  address: text(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
});

export const channelLeases = pgTable("channel_leases", {
  address: text().primaryKey(),
  leasedFor: text(),
  drafts: integer().notNull().default(1),
  sequence: bigint({ mode: "bigint" }).notNull(),
  leasedUntil: timestamp({ withTimezone: true }).notNull(),
});

export const sponsorshipCommitments = pgTable(
  "sponsorship_commitments",
  {
    network: text().notNull(),
    purpose: text().notNull(),
    reserves: integer().notNull(),
    dailyReserves: integer().notNull(),
    fee: bigint({ mode: "bigint" }).notNull(),
    hash: text().notNull(),
    source: text().notNull(),
    sequence: bigint({ mode: "bigint" }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    opens: text(),
    admittedAt: timestamp({ withTimezone: true }).notNull(),
    releasedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.network, table.hash] }),
    uniqueIndex("sponsorship_commitments_unreleased")
      .on(table.network, table.purpose)
      .where(sql`${table.releasedAt} is null and ${table.reserves} > 0`),
    index("sponsorship_commitments_admitted").on(table.admittedAt),
    index("sponsorship_commitments_released").on(table.releasedAt),
    check("sponsorship_commitments_reserves", sql`${table.reserves} >= 0`),
  ],
);

export const paymentRequests = pgTable(
  "payment_requests",
  {
    id: text().primaryKey(),
    requester: text()
      .notNull()
      .references(() => usernames.username),
    network: text().notNull(),
    assetId: text().notNull(),
    assetCode: text().notNull(),
    amount: bigint({ mode: "bigint" }).notNull(),
    note: text(),
    status: text({ enum: ["open", "paid", "cancelled"] }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp({ withTimezone: true }),
    payment: text(),
    paymentExpiresAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    uniqueIndex("payment_requests_payment")
      .on(table.payment)
      .where(sql`${table.payment} is not null`),
    index("payment_requests_open")
      .on(table.requester, table.network, table.createdAt)
      .where(sql`${table.status} = 'open'`),
    check("payment_requests_positive_amount", sql`${table.amount} > 0`),
    check(
      "payment_requests_cancelled_at",
      sql`${table.status} <> 'cancelled' or ${table.cancelledAt} is not null`,
    ),
    check(
      "payment_requests_paid_by_payment",
      sql`${table.status} <> 'paid' or ${table.payment} is not null`,
    ),
    check(
      "payment_requests_cancelled_unbound",
      sql`${table.status} <> 'cancelled' or ${table.payment} is null`,
    ),
    check(
      "payment_requests_binding_expires",
      sql`${table.status} <> 'open' or ((${table.payment} is null) = (${table.paymentExpiresAt} is null))`,
    ),
  ],
);
