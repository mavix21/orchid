import { Database } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  type AccountAddress,
  type Asset,
  AssetOrder,
  AssetOrderId,
  type UnclaimedFundsId,
  type SigningRequest,
  type SponsorshipUnavailable,
} from "../contract";
import { maxSponsoredTrustlines } from "../policy";
import { assetFromColumns, network, trustlineColumns } from "../record-network";
import {
  Applied,
  Expired,
  type LinkCleanup,
  Rejected,
  Sealed,
} from "./Chain.server";
import {
  type Admission,
  orSponsorshipUnavailable,
} from "./Sponsorships.server";
import { StoreFailure, stored } from "./store-failure.server";
import {
  authorizeExternalOrder,
  authorizeLinkCleanup,
  commitAuthorization,
  closeUnclaimedFunds,
  openedWallet,
  linkCleaned,
  linkCleanup,
  ordersOnUnclaimedFunds,
  inNetwork,
} from "./asset-order-links.server";
import {
  type AssetAuthorized,
  AssetConcluded,
  type AssetOrderRow,
  type AssetProposed,
  conclusionColumns,
  OpensJson,
  type StoredAssetOrder,
  type StoredOrder,
  StoredOrderJson,
  opensColumn,
  readRow,
} from "./asset-order-records.server";
import {
  SlotOccupied,
  WalletInactive,
  walletLock,
  swapInFlight,
} from "./slot.server";
import {
  pruneExpiredAssetOrderDrafts,
  stuckAssetOrders,
  receivedLinksToClean,
} from "./asset-order-sweep.server";
import { assetOrders, transfers, trustlines, wallets } from "./tables.server";
import type { Transaction } from "./transaction.server";
import {
  CleanUpReceivedLink,
  ReconcileAssetOrder,
  WorkQueue,
  announcer,
} from "./work-queue.server";

export {
  AssetAuthorized,
  AssetConcluded,
  AssetProposed,
  type ConcludedReceipt,
  ReceiveLinkExternal,
  type StoredAssetOrder,
  StoredExternalOrder,
  type StoredOrder,
  StoredOrderJson,
  assetPending,
  orderPending,
  toStoredExternalOrder,
} from "./asset-order-records.server";

export class AssetOrders extends Context.Service<
  AssetOrders,
  {
    find(
      id: AssetOrderId,
    ): Effect.Effect<Option.Option<StoredAssetOrder>, StoreFailure>;

    inFlightFor(
      wallet: AccountAddress,
    ): Effect.Effect<
      Option.Option<AssetAuthorized & { readonly order: AssetOrder }>,
      StoreFailure
    >;
    propose(
      order: StoredOrder,
      request: SigningRequest,
      opens: Option.Option<Asset>,
    ): Effect.Effect<StoredAssetOrder, StoreFailure>;
    redraft(
      proposed: AssetProposed,
      request: SigningRequest,
      opens: Option.Option<Asset>,
    ): Effect.Effect<StoredAssetOrder, StoreFailure>;
    authorize(
      proposed: AssetProposed,
      sealed: Sealed,
      admit: Admission,
    ): Effect.Effect<
      StoredAssetOrder | SlotOccupied | WalletInactive | SponsorshipUnavailable,
      StoreFailure
    >;
    authorizeExternal(
      proposed: AssetProposed,
      sealed: Sealed,
      admit: Admission,
    ): Effect.Effect<
      StoredAssetOrder | SlotOccupied | SponsorshipUnavailable,
      StoreFailure
    >;

    conclude(
      id: AssetOrderId,
      settlement: Applied | Rejected | Expired,
    ): Effect.Effect<AssetConcluded, StoreFailure>;
    inFlight(
      runStartedAt: DateTime.Utc,
    ): Effect.Effect<ReadonlyArray<AssetAuthorized>, StoreFailure>;
    readonly pruneExpiredDrafts: Effect.Effect<void, StoreFailure>;

    tracked(
      wallet: AccountAddress,
    ): Effect.Effect<ReadonlyArray<Asset>, StoreFailure>;

    forget(
      wallet: AccountAddress,
      asset: Asset,
    ): Effect.Effect<void, StoreFailure>;

    onUnclaimedFunds(
      unclaimedFunds: UnclaimedFundsId,
    ): Effect.Effect<ReadonlyArray<StoredAssetOrder>, StoreFailure>;

    receivedLinksToClean(
      runStartedAt: DateTime.Utc,
    ): Effect.Effect<ReadonlyArray<AssetConcluded>, StoreFailure>;

    linkCleanup(
      id: AssetOrderId,
    ): Effect.Effect<Option.Option<LinkCleanup>, StoreFailure>;

    authorizeLinkCleanup(
      id: AssetOrderId,
      expired: Option.Option<LinkCleanup>,
      cleanup: LinkCleanup,
      admit: Admission,
    ): Effect.Effect<LinkCleanup | SponsorshipUnavailable, StoreFailure>;

    linkCleaned(id: AssetOrderId): Effect.Effect<void, StoreFailure>;
  }
>()("@workspace/wallet/server/AssetOrders") {
  static readonly layer = Layer.effect(
    AssetOrders,
    Effect.gen(function* () {
      const db = yield* Database;

      const decode = (row: AssetOrderRow) =>
        Effect.try({
          try: () => readRow(row),
          catch: (cause) => new StoreFailure({ cause }),
        });

      const signed = Effect.fn("AssetOrders.signed")(function* (
        row: AssetOrderRow,
      ) {
        const stored = yield* decode(row);

        if (!Predicate.isTagged(stored, "AssetAuthorized"))
          return yield* new StoreFailure({
            cause: new Error("Invalid in-flight state"),
          });

        return stored;
      });

      const find = Effect.fn("AssetOrders.find")(function* (id: AssetOrderId) {
        const rows = yield* db
          .select()
          .from(assetOrders)
          .where(and(inNetwork, eq(assetOrders.id, id)));

        return rows[0] ? Option.some(yield* decode(rows[0])) : Option.none();
      });

      const found = Effect.fn("AssetOrders.found")(function* (
        id: AssetOrderId,
      ) {
        const existing = yield* find(id);

        if (Option.isNone(existing))
          return yield* new StoreFailure({
            cause: new Error("Asset order belongs to another network"),
          });

        return existing.value;
      });

      const inFlightFor = Effect.fn("AssetOrders.inFlightFor")(function* (
        wallet: AccountAddress,
      ) {
        const rows = yield* db
          .select()
          .from(assetOrders)
          .where(
            and(
              inNetwork,
              eq(assetOrders.wallet, wallet),
              eq(assetOrders.status, "authorized"),
            ),
          );

        if (!rows[0]) return Option.none();

        const stored = yield* signed(rows[0]);

        if (!(stored.order instanceof AssetOrder))
          return yield* new StoreFailure({
            cause: new Error("Wallet in-flight row is not a wallet order"),
          });

        return Option.some({ ...stored, order: stored.order });
      });

      const propose = Effect.fn("AssetOrders.propose")(function* (
        order: StoredOrder,
        request: SigningRequest,
        opens: Option.Option<Asset>,
      ) {
        const value = {
          id: order.id,
          wallet: order instanceof AssetOrder ? order.wallet : null,
          order: Schema.encodeSync(StoredOrderJson)(order),
          opens: opensColumn(opens),
          openedWallet: openedWallet(order),
          balanceId:
            Predicate.isTagged(order.action, "ClaimUnclaimedFunds") ||
            Predicate.isTagged(order.action, "ReceiveLink") ||
            Predicate.isTagged(order.action, "ReceiveLinkExternal")
              ? order.action.unclaimedFunds
              : null,
          network,
          envelope: request.envelope,
          expiresAt: DateTime.toDateUtc(request.expiresAt),
        };

        const rows = yield* db
          .insert(assetOrders)
          .values({ ...value, status: "proposed" })
          .onConflictDoNothing()
          .returning();

        return rows[0] ? yield* decode(rows[0]) : yield* found(order.id);
      });

      const redraft = Effect.fn("AssetOrders.redraft")(function* (
        proposed: AssetProposed,
        request: SigningRequest,
        opens: Option.Option<Asset>,
      ) {
        const rows = yield* db
          .update(assetOrders)
          .set({
            envelope: request.envelope,
            expiresAt: DateTime.toDateUtc(request.expiresAt),
            opens: opensColumn(opens),
            openedWallet: openedWallet(proposed.order),
          })
          .where(
            and(
              inNetwork,
              eq(assetOrders.id, proposed.order.id),
              eq(assetOrders.status, "proposed"),
              eq(assetOrders.envelope, proposed.request.envelope),
            ),
          )
          .returning();

        return rows[0]
          ? yield* decode(rows[0])
          : yield* found(proposed.order.id);
      });

      const authorize = (
        proposed: AssetProposed,
        sealed: Sealed,
        admit: Admission,
      ) =>
        db.transaction((tx) =>
          Effect.gen(function* () {
            if (!(proposed.order instanceof AssetOrder))
              return yield* new StoreFailure({
                cause: new Error(
                  "Wallet authorization requires a wallet order",
                ),
              });

            const { id, wallet } = proposed.order;

            yield* tx.execute(walletLock(wallet));

            const owner = yield* tx
              .select({ status: wallets.status })
              .from(wallets)
              .where(
                and(eq(wallets.network, network), eq(wallets.address, wallet)),
              );

            if (owner[0]?.status !== "active") return new WalletInactive();

            const held = yield* tx
              .select({ id: assetOrders.id })
              .from(assetOrders)
              .where(
                and(
                  inNetwork,
                  eq(assetOrders.wallet, wallet),
                  eq(assetOrders.status, "authorized"),
                ),
              );

            const paying = yield* tx
              .select({ id: transfers.id })
              .from(transfers)
              .where(
                and(
                  eq(transfers.network, network),
                  eq(transfers.sender, wallet),
                  eq(transfers.status, "authorized"),
                ),
              );

            if (
              paying[0] ||
              (yield* swapInFlight(tx, wallet))[0] ||
              (held[0] && held[0].id !== id)
            )
              return new SlotOccupied();

            return yield* commitAuthorization(
              tx,
              proposed,
              sealed,
              decode,
              admit,
            );
          }),
        );

      const line = (wallet: AccountAddress, asset: Asset) => ({
        address: wallet,
        network,
        ...trustlineColumns(asset),
      });

      const track = (tx: Transaction, wallet: AccountAddress, asset: Asset) =>
        tx.insert(trustlines).values(line(wallet, asset)).onConflictDoNothing();

      const untrack = (
        executor: typeof db | Transaction,
        wallet: AccountAddress,
        asset: Asset,
      ) => {
        const { code, issuer } = trustlineColumns(asset);

        return executor
          .delete(trustlines)
          .where(
            and(
              eq(trustlines.address, wallet),
              eq(trustlines.network, network),
              eq(trustlines.code, code),
              eq(trustlines.issuer, issuer),
            ),
          );
      };

      const applied = Effect.fn("AssetOrders.applied")(function* (
        tx: Transaction,
        row: AssetOrderRow,
        now: DateTime.Utc,
      ) {
        const stored = Schema.decodeSync(StoredOrderJson)(row.order);

        if (!(stored instanceof AssetOrder)) {
          yield* closeUnclaimedFunds(tx, stored.action.unclaimedFunds, now);

          return;
        }

        const { wallet, action } = stored;

        yield* Match.valueTags(action, {
          OpenTrustline: ({ asset }) =>
            track(tx, wallet, asset).pipe(Effect.asVoid),
          CloseTrustline: ({ asset }) =>
            untrack(tx, wallet, asset).pipe(Effect.asVoid),
          ClaimUnclaimedFunds: ({ unclaimedFunds }) =>
            closeUnclaimedFunds(tx, unclaimedFunds, now),
          ReceiveLink: ({ unclaimedFunds }) =>
            closeUnclaimedFunds(tx, unclaimedFunds, now),
        });

        if (row.opens)
          yield* track(tx, wallet, Schema.decodeSync(OpensJson)(row.opens));
      });

      const conclude = Effect.fn("AssetOrders.conclude")(function* (
        id: AssetOrderId,
        settlement: Applied | Rejected | Expired,
      ) {
        const now = yield* DateTime.now;
        const values = conclusionColumns(settlement, now);

        const written = yield* db.transaction((tx) =>
          Effect.gen(function* () {
            const rows = yield* tx
              .update(assetOrders)
              .set(values)
              .where(
                and(
                  inNetwork,
                  eq(assetOrders.id, id),
                  eq(assetOrders.status, "authorized"),
                ),
              )
              .returning();

            if (rows[0] && values.status === "settled")
              yield* applied(tx, rows[0], now);

            return rows[0];
          }),
        );

        const current = written
          ? yield* decode(written)
          : Option.getOrUndefined(yield* find(id));

        if (!Predicate.isTagged(current, "AssetConcluded"))
          return yield* new StoreFailure({
            cause: new Error("Asset order is not concluded"),
          });

        return current;
      });

      const tracked = Effect.fn("AssetOrders.tracked")(function* (
        wallet: AccountAddress,
      ) {
        const rows = yield* db
          .select({ code: trustlines.code, issuer: trustlines.issuer })
          .from(trustlines)
          .where(
            and(
              eq(trustlines.address, wallet),
              eq(trustlines.network, network),
            ),
          )
          .orderBy(trustlines.openedAt, trustlines.code, trustlines.issuer)
          .limit(maxSponsoredTrustlines * 4);

        return rows.map(assetFromColumns);
      });

      const announce = announcer(yield* WorkQueue);

      const announceAuthorized = (
        outcome:
          | StoredAssetOrder
          | SlotOccupied
          | WalletInactive
          | SponsorshipUnavailable,
      ) =>
        Predicate.isTagged(outcome, "AssetAuthorized")
          ? announce(new ReconcileAssetOrder({ id: outcome.order.id }))
          : Effect.void;

      const announceConcluded = (concluded: AssetConcluded) =>
        (Predicate.isTagged(concluded.order.action, "ReceiveLink") ||
          Predicate.isTagged(concluded.order.action, "ReceiveLinkExternal")) &&
        (Predicate.isTagged(concluded.receipt, "AssetSettled") ||
          Predicate.isTagged(concluded.receipt, "ExternalLinkSettled"))
          ? announce(new CleanUpReceivedLink({ id: concluded.order.id }))
          : Effect.void;

      return AssetOrders.of({
        find: (id) => stored(find(id)),
        inFlightFor: (wallet) => stored(inFlightFor(wallet)),
        propose: (order, request, opens) =>
          stored(propose(order, request, opens)),
        redraft: (proposed, request, opens) =>
          stored(redraft(proposed, request, opens)),
        authorize: (proposed, sealed, admit) =>
          stored(
            authorize(proposed, sealed, admit).pipe(
              orSponsorshipUnavailable,
              Effect.tap(announceAuthorized),
            ),
          ),
        authorizeExternal: (proposed, sealed, admit) =>
          stored(
            authorizeExternalOrder(proposed, sealed, decode, admit).pipe(
              orSponsorshipUnavailable,
              Effect.provideService(Database, db),
              Effect.tap(announceAuthorized),
            ),
          ),
        conclude: (id, settlement) =>
          stored(conclude(id, settlement).pipe(Effect.tap(announceConcluded))),
        inFlight: (runStartedAt) =>
          stored(
            stuckAssetOrders(runStartedAt, signed).pipe(
              Effect.provideService(Database, db),
            ),
          ),
        pruneExpiredDrafts: stored(
          pruneExpiredAssetOrderDrafts().pipe(
            Effect.provideService(Database, db),
          ),
        ),
        tracked: (wallet) => stored(tracked(wallet)),
        onUnclaimedFunds: (unclaimedFunds) =>
          stored(
            ordersOnUnclaimedFunds(unclaimedFunds, decode).pipe(
              Effect.provideService(Database, db),
            ),
          ),
        receivedLinksToClean: (runStartedAt) =>
          stored(
            receivedLinksToClean(runStartedAt, decode).pipe(
              Effect.provideService(Database, db),
            ),
          ),
        linkCleanup: (id) =>
          stored(linkCleanup(id).pipe(Effect.provideService(Database, db))),
        authorizeLinkCleanup: (id, expired, cleanup, admit) =>
          stored(
            authorizeLinkCleanup(id, expired, cleanup, admit).pipe(
              orSponsorshipUnavailable,
              Effect.provideService(Database, db),
            ),
          ),
        linkCleaned: (id) =>
          stored(linkCleaned(id).pipe(Effect.provideService(Database, db))),
        forget: (wallet, asset) =>
          stored(untrack(db, wallet, asset).pipe(Effect.asVoid)),
      });
    }),
  );
}
