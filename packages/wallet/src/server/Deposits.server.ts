import { Database } from "@workspace/db";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
} from "drizzle-orm";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AccountAddress, PositiveAmount, precisionOf } from "../contract";
import { assetColumns, network } from "../record-network";
import { innerHashOf } from "./chain-settlement.server";
import { AssetEvent } from "./chain-deposits.server";
import { closeUnclaimedFunds } from "./asset-order-links.server";
import { StoreFailure, stored } from "./store-failure.server";
import {
  assetOrders,
  depositCursors,
  deposits,
  swaps,
  transfers,
  wallets,
} from "./tables.server";

export interface DepositCursor {
  readonly feed: string;
  readonly cursor: string;
  readonly ledger: number;
  readonly closedAt: Option.Option<DateTime.Utc>;
}

export interface DepositCheck {
  readonly ledger: number;
  readonly closedAt: DateTime.Utc;
}

export interface WalletCheck {
  readonly address: AccountAddress;
  readonly ledger: Option.Option<number>;
}

export type DepositAdvance = Data.TaggedEnum<{
  Feed: { readonly cursor: DepositCursor };
  Wallets: {
    readonly addresses: ReadonlyArray<AccountAddress>;
    readonly check: DepositCheck;
  };
}>;

export const DepositAdvance = Data.taggedEnum<DepositAdvance>();

export class Deposits extends Context.Service<
  Deposits,
  {
    cursor(
      feed: string,
    ): Effect.Effect<Option.Option<DepositCursor>, StoreFailure>;
    checked(
      address: AccountAddress,
    ): Effect.Effect<Option.Option<DepositCheck>, StoreFailure>;
    checkedBefore(
      ledger: number,
      limit: number,
    ): Effect.Effect<ReadonlyArray<WalletCheck>, StoreFailure>;
    store(
      events: ReadonlyArray<AssetEvent>,
      advance: Option.Option<DepositAdvance>,
    ): Effect.Effect<void, StoreFailure>;
  }
>()("@workspace/wallet/server/Deposits") {
  static readonly layer = Layer.effect(
    Deposits,
    Effect.gen(function* () {
      const db = yield* Database;

      const cursor = (feed: string) =>
        stored(
          db
            .select()
            .from(depositCursors)
            .where(
              and(
                eq(depositCursors.network, network),
                eq(depositCursors.contractId, feed),
              ),
            )
            .pipe(
              Effect.map((rows) =>
                Option.fromUndefinedOr(rows[0]).pipe(
                  Option.map((row): DepositCursor => ({
                    feed,
                    cursor: row.cursor,
                    ledger: row.ledger,
                    closedAt: Option.fromNullishOr(row.closedAt).pipe(
                      Option.map(DateTime.fromDateUnsafe),
                    ),
                  })),
                ),
              ),
            ),
        );

      const checked = (address: AccountAddress) =>
        stored(
          db
            .select({
              ledger: wallets.depositCheckLedger,
              closedAt: wallets.depositCheckClosedAt,
            })
            .from(wallets)
            .where(
              and(eq(wallets.address, address), eq(wallets.network, network)),
            )
            .pipe(
              Effect.map((rows) =>
                Option.fromUndefinedOr(rows[0]).pipe(
                  Option.flatMap(({ ledger, closedAt }) =>
                    ledger === null || closedAt === null
                      ? Option.none()
                      : Option.some<DepositCheck>({
                          ledger,
                          closedAt: DateTime.fromDateUnsafe(closedAt),
                        }),
                  ),
                ),
              ),
            ),
        );

      const checkedBefore = (ledger: number, limit: number) =>
        stored(
          db
            .select({
              address: wallets.address,
              ledger: wallets.depositCheckLedger,
            })
            .from(wallets)
            .where(
              and(
                eq(wallets.network, network),
                eq(wallets.status, "active"),
                or(
                  isNull(wallets.depositCheckLedger),
                  lt(wallets.depositCheckLedger, ledger),
                ),
              ),
            )
            .orderBy(
              sql`${wallets.depositCheckLedger} asc nulls first`,
              asc(wallets.address),
            )
            .limit(limit)
            .pipe(
              Effect.map((rows) =>
                rows.map((row): WalletCheck => ({
                  address: Schema.decodeSync(AccountAddress)(row.address),
                  ledger: Option.fromNullishOr(row.ledger),
                })),
              ),
            ),
        );

      const store = (
        events: ReadonlyArray<AssetEvent>,
        advance: Option.Option<DepositAdvance>,
      ) =>
        stored(
          db.transaction((tx) =>
            Effect.gen(function* () {
              const payments = events.filter(AssetEvent.$is("Payment"));

              const claims = events.filter(
                AssetEvent.$is("UnclaimedFundsClaim"),
              );

              const recipients = [
                ...new Set(payments.map((payment) => payment.to)),
              ];

              const known =
                recipients.length === 0
                  ? []
                  : yield* tx
                      .select({ address: wallets.address })
                      .from(wallets)
                      .where(
                        and(
                          eq(wallets.network, network),
                          inArray(wallets.address, recipients),
                        ),
                      );

              const addressed = payments.filter((payment) =>
                known.some((wallet) => wallet.address === payment.to),
              );

              const hashes = [
                ...new Set(addressed.map((payment) => payment.hash)),
              ];

              const orchidHashes =
                hashes.length === 0
                  ? []
                  : [
                      ...(yield* tx
                        .select({ hash: transfers.hash })
                        .from(transfers)
                        .where(inArray(transfers.hash, hashes))),
                      ...(yield* tx
                        .select({ hash: assetOrders.hash })
                        .from(assetOrders)
                        .where(inArray(assetOrders.hash, hashes))),
                    ];

              const earliest = Math.min(
                ...addressed.map((payment) =>
                  DateTime.toEpochMillis(payment.closedAt),
                ),
              );

              const swapOrders =
                addressed.length === 0
                  ? []
                  : yield* tx
                      .select({
                        wallet: swaps.wallet,
                        hash: swaps.hash,
                        envelope: swaps.envelope,
                      })
                      .from(swaps)
                      .where(
                        and(
                          eq(swaps.network, network),
                          inArray(swaps.wallet, recipients),
                          isNotNull(swaps.hash),
                          or(
                            isNull(swaps.concludedAt),
                            gte(swaps.concludedAt, new Date(earliest)),
                          ),
                        ),
                      );

              const swapHashes = swapOrders.map(
                ({ wallet, hash, envelope }) => ({
                  wallet,
                  hash,
                  inner: envelope && innerHashOf(envelope),
                }),
              );

              const rows = addressed.flatMap((payment) => {
                const sender = Schema.decodeOption(AccountAddress)(
                  payment.from,
                );

                const amount = Schema.decodeOption(PositiveAmount)(
                  payment.amount.toString(),
                ).pipe(
                  Option.filter(
                    (units) => units <= precisionOf(payment.asset).maximum,
                  ),
                );

                return Option.isSome(sender) &&
                  Option.isSome(amount) &&
                  !orchidHashes.some((own) => own.hash === payment.hash) &&
                  !swapHashes.some(
                    (swap) =>
                      swap.wallet === payment.to &&
                      (swap.hash === payment.hash ||
                        swap.inner === payment.hash),
                  )
                  ? [
                      {
                        network,
                        eventId: payment.eventId,
                        wallet: payment.to,
                        ...assetColumns(payment.asset),
                        amount: amount.value,
                        sender: sender.value,
                        hash: payment.hash,
                        closedAt: DateTime.toDateUtc(payment.closedAt),
                      },
                    ]
                  : [];
              });

              if (rows.length > 0)
                yield* tx
                  .insert(deposits)
                  .values(rows)
                  .onConflictDoNothing({
                    target: [deposits.network, deposits.eventId],
                  });

              const open =
                claims.length === 0
                  ? []
                  : yield* tx
                      .select({ unclaimedFunds: transfers.balanceId })
                      .from(transfers)
                      .where(
                        and(
                          eq(transfers.network, network),
                          eq(transfers.status, "settled"),
                          isNull(transfers.balanceClosedAt),
                          inArray(
                            transfers.balanceId,
                            claims.map((claim) => claim.unclaimedFunds),
                          ),
                        ),
                      );

              yield* Effect.forEach(
                claims.filter((claim) =>
                  open.some(
                    (entry) => entry.unclaimedFunds === claim.unclaimedFunds,
                  ),
                ),
                (claim) =>
                  closeUnclaimedFunds(tx, claim.unclaimedFunds, claim.closedAt),
                { discard: true },
              );

              if (Option.isNone(advance)) return;

              if (DepositAdvance.$is("Wallets")(advance.value)) {
                const { addresses, check } = advance.value;

                yield* tx
                  .update(wallets)
                  .set({
                    depositCheckLedger: check.ledger,
                    depositCheckClosedAt: DateTime.toDateUtc(check.closedAt),
                  })
                  .where(
                    and(
                      inArray(wallets.address, addresses),
                      eq(wallets.network, network),
                    ),
                  );

                return;
              }

              const { cursor } = advance.value;

              const closedAt = Option.getOrNull(
                Option.map(cursor.closedAt, DateTime.toDateUtc),
              );

              yield* tx
                .insert(depositCursors)
                .values({
                  network,
                  contractId: cursor.feed,
                  cursor: cursor.cursor,
                  ledger: cursor.ledger,
                  closedAt,
                })
                .onConflictDoUpdate({
                  target: [depositCursors.network, depositCursors.contractId],
                  set: {
                    cursor: cursor.cursor,
                    ledger: cursor.ledger,
                    closedAt,
                  },
                });
            }),
          ),
        );

      return Deposits.of({ cursor, checked, checkedBefore, store });
    }),
  );
}
