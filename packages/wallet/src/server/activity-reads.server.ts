import { Database } from "@workspace/db";
import {
  type AnyColumn,
  and,
  desc,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  AccountAddress,
  ActivityCursor,
  type ActivityEntry,
  ActivityPage,
  AssetOrder,
} from "../contract";
import { activityPageSize } from "../policy";
import { StoreFailure } from "./Directory.server";
import { profileOf } from "./username-standing.server";
import {
  type Closers,
  type Profiles,
  depositEntry,
  linkClaimEntry,
  receivedEntry,
  sentEntry,
  swapEntry,
} from "./activity-entries.server";
import { StoredOrderJson } from "./asset-order-records.server";
import {
  assetOrders,
  deposits,
  swaps,
  transfers,
  usernames,
} from "./tables.server";

const timeKey = (column: AnyColumn) =>
  sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

const olderThan = (
  time: AnyColumn,
  id: AnyColumn,
  before: Option.Option<ActivityCursor>,
) =>
  Option.match(before, {
    onNone: () => undefined,
    onSome: (cursor) =>
      sql`(${time}, ${id}) < (${cursor.slice(0, 27)}::timestamptz, ${cursor.slice(28)})`,
  });

const cursorOf = (key: string, id: string) =>
  Schema.decodeSync(ActivityCursor)(`${key}_${id}`);

type Candidate = Data.TaggedEnum<{
  Sent: {
    readonly cursor: ActivityCursor;
    readonly row: typeof transfers.$inferSelect;
  };
  Received: {
    readonly cursor: ActivityCursor;
    readonly row: typeof transfers.$inferSelect;
    readonly username: string;
  };
  LinkClaim: {
    readonly cursor: ActivityCursor;
    readonly id: string;
    readonly concludedAt: Date;
    readonly transferOrder: string;
    readonly sender: string;
    readonly username: string;
  };
  Swapped: {
    readonly cursor: ActivityCursor;
    readonly id: string;
    readonly terms: string;
    readonly spent: bigint | null;
    readonly received: bigint;
    readonly concludedAt: Date;
  };
  Deposited: {
    readonly cursor: ActivityCursor;
    readonly row: typeof deposits.$inferSelect;
  };
}>;

const Candidate = Data.taggedEnum<Candidate>();

const isClosed = (
  row: typeof transfers.$inferSelect,
): row is typeof transfers.$inferSelect & { readonly balanceId: string } =>
  row.balanceId !== null && row.balanceClosedAt !== null;

const newestFirst = (left: Candidate, right: Candidate) =>
  left.cursor < right.cursor ? 1 : left.cursor > right.cursor ? -1 : 0;

export interface ActivityQuery {
  readonly address: AccountAddress;
  readonly destinationPrefixes: ReadonlyArray<string>;
  readonly network: string;
  readonly before: ActivityCursor | undefined;
}

export const activityFor = Effect.fn("Transfers.activity")(function* ({
  address,
  destinationPrefixes,
  network,
  before,
}: ActivityQuery) {
  const db = yield* Database;
  const cursor = Option.fromNullishOr(before);
  const fetched = activityPageSize + 1;

  const sent = yield* db
    .select({
      row: getTableColumns(transfers),
      key: timeKey(transfers.createdAt),
    })
    .from(transfers)
    .where(
      and(
        eq(transfers.network, network),
        eq(transfers.sender, address),
        ne(transfers.status, "proposed"),
        olderThan(transfers.createdAt, transfers.id, cursor),
      ),
    )
    .orderBy(desc(transfers.createdAt), desc(transfers.id))
    .limit(fetched);

  const received = yield* db
    .select({
      row: getTableColumns(transfers),
      key: timeKey(transfers.createdAt),
      username: usernames.username,
    })
    .from(transfers)
    .innerJoin(usernames, eq(usernames.address, transfers.sender))
    .where(
      and(
        eq(transfers.network, network),
        eq(transfers.recipient, address),
        ne(transfers.sender, address),
        eq(transfers.status, "settled"),
        olderThan(transfers.createdAt, transfers.id, cursor),
      ),
    )
    .orderBy(desc(transfers.createdAt), desc(transfers.id))
    .limit(fetched);

  const action = sql`${assetOrders.order}::jsonb -> 'action'`;

  const claims = yield* db
    .select({
      id: assetOrders.id,
      key: timeKey(assetOrders.concludedAt),
      concludedAt: assetOrders.concludedAt,
      transferOrder: transfers.order,
      sender: transfers.sender,
      username: usernames.username,
    })
    .from(assetOrders)
    .innerJoin(
      transfers,
      and(
        eq(transfers.balanceId, assetOrders.balanceId),
        eq(transfers.network, assetOrders.network),
        eq(transfers.claimableKind, "paymentLink"),
        eq(transfers.status, "settled"),
      ),
    )
    .innerJoin(usernames, eq(usernames.address, transfers.sender))
    .where(
      and(
        eq(assetOrders.network, network),
        eq(assetOrders.status, "settled"),
        isNotNull(assetOrders.concludedAt),
        or(
          and(
            sql`${action} ->> '_tag' = 'ReceiveLink'`,
            eq(assetOrders.wallet, address),
          ),
          and(
            sql`${action} ->> '_tag' = 'ReceiveLinkExternal'`,
            or(
              sql`${action} ->> 'destination' = ${address}`,
              ...destinationPrefixes.map(
                (prefix) =>
                  sql`starts_with(${action} ->> 'destination', ${prefix})`,
              ),
            ),
          ),
        ),
        olderThan(assetOrders.concludedAt, assetOrders.id, cursor),
      ),
    )
    .orderBy(desc(assetOrders.concludedAt), desc(assetOrders.id))
    .limit(fetched);

  const exchanged = yield* db
    .select({
      id: swaps.id,
      key: timeKey(swaps.concludedAt),
      concludedAt: swaps.concludedAt,
      terms: swaps.terms,
      spent: swaps.spent,
      received: swaps.received,
    })
    .from(swaps)
    .where(
      and(
        eq(swaps.network, network),
        eq(swaps.wallet, address),
        isNotNull(swaps.received),
        isNotNull(swaps.concludedAt),
        olderThan(swaps.concludedAt, swaps.id, cursor),
      ),
    )
    .orderBy(desc(swaps.concludedAt), desc(swaps.id))
    .limit(fetched);

  const deposited = yield* db
    .select({
      row: getTableColumns(deposits),
      key: timeKey(deposits.closedAt),
    })
    .from(deposits)
    .where(
      and(
        eq(deposits.network, network),
        eq(deposits.wallet, address),
        olderThan(deposits.closedAt, deposits.id, cursor),
      ),
    )
    .orderBy(desc(deposits.closedAt), desc(deposits.id))
    .limit(fetched);

  const candidates = yield* Effect.try({
    try: (): ReadonlyArray<Candidate> => [
      ...sent.map((entry) =>
        Candidate.Sent({
          cursor: cursorOf(entry.key, entry.row.id),
          row: entry.row,
        }),
      ),
      ...received.map((entry) =>
        Candidate.Received({
          cursor: cursorOf(entry.key, entry.row.id),
          row: entry.row,
          username: entry.username,
        }),
      ),
      ...claims.flatMap((entry) =>
        entry.concludedAt === null
          ? []
          : [
              Candidate.LinkClaim({
                cursor: cursorOf(entry.key, entry.id),
                id: entry.id,
                concludedAt: entry.concludedAt,
                transferOrder: entry.transferOrder,
                sender: entry.sender,
                username: entry.username,
              }),
            ],
      ),
      ...exchanged.flatMap((entry) =>
        entry.concludedAt === null || entry.received === null
          ? []
          : [
              Candidate.Swapped({
                cursor: cursorOf(entry.key, entry.id),
                id: entry.id,
                terms: entry.terms,
                spent: entry.spent,
                received: entry.received,
                concludedAt: entry.concludedAt,
              }),
            ],
      ),
      ...deposited.map((entry) =>
        Candidate.Deposited({
          cursor: cursorOf(entry.key, entry.row.id),
          row: entry.row,
        }),
      ),
    ],
    catch: (cause) => new StoreFailure({ cause }),
  });

  const ordered = [...candidates].sort(newestFirst);
  const page = ordered.slice(0, activityPageSize);

  const closedIds = page.flatMap((candidate) =>
    Candidate.$match(candidate, {
      Sent: ({ row }) => (isClosed(row) ? [row.balanceId] : []),
      Received: ({ row }) => (isClosed(row) ? [row.balanceId] : []),
      LinkClaim: () => [],
      Swapped: () => [],
      Deposited: () => [],
    }),
  );

  const closing =
    closedIds.length === 0
      ? []
      : yield* db
          .select({
            unclaimedFunds: assetOrders.balanceId,
            order: assetOrders.order,
            openedWallet: assetOrders.openedWallet,
          })
          .from(assetOrders)
          .where(
            and(
              eq(assetOrders.network, network),
              eq(assetOrders.status, "settled"),
              inArray(assetOrders.balanceId, closedIds),
            ),
          )
          .orderBy(desc(assetOrders.concludedAt));

  const closers = yield* Effect.try({
    try: (): Closers => {
      const byUnclaimedFunds = new Map<
        string,
        {
          order: typeof StoredOrderJson.Type;
          openedWallet: boolean;
        }
      >();

      for (const entry of closing)
        if (
          entry.unclaimedFunds !== null &&
          !byUnclaimedFunds.has(entry.unclaimedFunds)
        )
          byUnclaimedFunds.set(entry.unclaimedFunds, {
            order: Schema.decodeSync(StoredOrderJson)(entry.order),
            openedWallet: entry.openedWallet,
          });

      return byUnclaimedFunds;
    },
    catch: (cause) => new StoreFailure({ cause }),
  });

  const claimers = [...closers.values()].flatMap(({ order }) =>
    order instanceof AssetOrder ? [order.wallet] : [],
  );

  const named =
    claimers.length === 0
      ? []
      : yield* db
          .select({ address: usernames.address, username: usernames.username })
          .from(usernames)
          .where(inArray(usernames.address, claimers));

  const profiles = yield* Effect.try({
    try: (): Profiles =>
      new Map(named.map((entry) => [entry.address, profileOf(entry)])),
    catch: (cause) => new StoreFailure({ cause }),
  });

  const entries = yield* Effect.forEach(
    page,
    (candidate): Effect.Effect<ActivityEntry, StoreFailure> =>
      Candidate.$match(candidate, {
        Sent: (sentCandidate) => sentEntry(sentCandidate, closers, profiles),
        Received: (receivedCandidate) =>
          receivedEntry(receivedCandidate, closers),
        LinkClaim: linkClaimEntry,
        Swapped: swapEntry,
        Deposited: ({ row }) => depositEntry(row),
      }),
  );

  return new ActivityPage({
    entries,
    next: ordered.length > activityPageSize ? page.at(-1)?.cursor : undefined,
  });
});
