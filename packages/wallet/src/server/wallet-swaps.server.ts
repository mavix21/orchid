import { Database } from "@workspace/db";
import { and, eq, isNull, lte, gt } from "drizzle-orm";
import * as HttpClient from "effect/http/HttpClient";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import {
  type Approval,
  type AccountAddress,
  NotOpened,
  PositiveAmount,
  SigningRequest,
  SlotOccupied,
  type SwapStep,
  type DraftSwapStep,
  type SwapPort,
  SwapReceipt,
  SwapFunds,
  type ServerFailure,
  SwapTerms,
  UnsignedEnvelope,
  baseAsset,
} from "../contract";
import { sameSwapTerms } from "../contract/swap";
import { approvalMargin } from "../policy";
import { network } from "../record-network";
import { Chain, Sealed, ifApproved } from "./Chain.server";
import { Directory } from "./Directory.server";
import {
  orSponsorshipUnavailable,
  type Admission,
} from "./Sponsorships.server";
import { concealFailure } from "./failures.server";
import { pendingSwap, swapInFlight, walletLock } from "./slot.server";
import { stored } from "./store-failure.server";
import {
  isQualified,
  qualifySwap,
  spendableFunds,
} from "./swap-qualification.server";
import { quoteSwap } from "./swap.server";
import {
  nextToCheck,
  notCheckedSince,
  stuckSince,
} from "./sweep-selection.server";
import { assetOrders, swaps, transfers, wallets } from "./tables.server";
import { live } from "./wallet-reads.server";
import { sponsorshipFlow } from "./wallet-sponsorship.server";
import { WorkQueue, announcer, ReconcileSwap } from "./work-queue.server";

type Row = typeof swaps.$inferSelect;

const TermsJson = Schema.fromJsonString(SwapTerms);
const byId = (id: string) => and(eq(swaps.network, network), eq(swaps.id, id));

const Result = Data.taggedEnum<DraftSwapStep | SwapStep>();

const receipt = (row: Row) => {
  if (row.failure) return Result.SwapFailed({ reason: row.failure });

  if (row.received && row.concludedAt)
    return Result.SwapSettled({
      spent: PositiveAmount.make(
        row.spent ?? Schema.decodeSync(TermsJson)(row.terms).input,
      ),
      received: PositiveAmount.make(row.received),
      settledAt: DateTime.makeUnsafe(row.concludedAt),
    });

  return Result.SwapPending({ expiresAt: DateTime.makeUnsafe(row.expiresAt) });
};

export const swapFlow = Effect.gen(function* () {
  const client = yield* HttpClient.HttpClient;
  const db = yield* Database;
  const chain = yield* Chain;
  const directory = yield* Directory;
  const sponsorship = yield* sponsorshipFlow;
  const announce = announcer(yield* WorkQueue);

  const find = (id: string) =>
    stored(
      db
        .select()
        .from(swaps)
        .where(byId(id))
        .pipe(Effect.map((rows) => rows[0])),
    );

  const reconcile = Effect.fn("Wallet.reconcileSwap")(function* (row: Row) {
    if (row.concludedAt || !row.envelope || !row.hash) return receipt(row);

    const sealed = new Sealed({
      envelope: row.envelope,
      hash: row.hash,
      expiresAt: DateTime.makeUnsafe(row.expiresAt),
    });

    const outcome = yield* chain.settlement(sealed);

    const conclusion = Match.valueTags(outcome, {
      Applied: ({ at, received, spent }) => {
        const terms = Schema.decodeSync(TermsJson)(row.terms);

        if (!received || received < terms.minimum) return;

        if (
          terms.sendMax !== undefined &&
          (received !== terms.netOutput || !spent || spent > terms.sendMax)
        )
          return;

        return {
          concludedAt: DateTime.toDateUtc(at),
          received,
          spent: terms.sendMax === undefined ? terms.input : spent,
        };
      },
      Rejected: ({ code }): Partial<Row> => ({
        failure:
          code === "belowMinimum" || code === "aboveMaximum"
            ? code
            : "rejected",
      }),
      Expired: (): Partial<Row> => ({ failure: "expired" }),
      Undecided: () => undefined,
    });

    if (!conclusion) {
      if (
        Predicate.isTagged(outcome, "Undecided") &&
        DateTime.isLessThan(yield* DateTime.now, sealed.expiresAt)
      )
        yield* chain.submit(sealed).pipe(Effect.ignore);

      return receipt(row);
    }

    const [written] = yield* stored(
      db
        .update(swaps)
        .set({
          concludedAt: DateTime.toDateUtc(yield* DateTime.now),
          ...conclusion,
        })
        .where(and(byId(row.id), pendingSwap))
        .returning(),
    );

    return receipt(written ?? (yield* find(row.id)) ?? row);
  });

  const recover = Effect.fn("Wallet.recoverSwap")(function* (id: string) {
    const row = yield* find(id);

    if (!row?.hash || row.concludedAt) return Option.none<DateTime.Utc>();
    const result = yield* reconcile(row);

    return Predicate.isTagged(result, "SwapPending")
      ? Option.some(result.expiresAt)
      : Option.none<DateTime.Utc>();
  });

  const state = Effect.fn("Wallet.swapState")(function* (
    wallet: AccountAddress,
  ) {
    const owner = yield* directory.byAddress(wallet);

    if (Option.isNone(owner) || owner.value.status !== "active") return;
    const holdings = yield* chain.holdings(wallet, [baseAsset]);

    if (Option.isSome(holdings))
      return {
        holdings: holdings.value,
        currentSequence: holdings.value.sequence,
      };
  });

  const draftSwap = Effect.fn("Wallet.draftSwap")(function* (
    input: Parameters<typeof quoteSwap>[1],
  ) {
    const account = yield* state(input.wallet);

    if (!account) return new NotOpened();

    const quote = yield* quoteSwap(account.holdings, input).pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    );

    if (!Predicate.isTagged(quote, "SwapQuoted")) return quote;
    const { terms } = quote;
    const { currentSequence } = account;
    const draft = yield* quote.build(terms, currentSequence);

    if (!Predicate.isTagged(draft, "SwapDraft")) return draft;
    const expiresAt = DateTime.makeUnsafe(terms.maxTime * 1000);
    const request = new SigningRequest({ envelope: draft.envelope, expiresAt });

    const [created] = yield* stored(
      db
        .insert(swaps)
        .values({
          id: terms.route,
          wallet: terms.wallet,
          network,
          terms: Schema.encodeSync(TermsJson)(terms),
          draft: draft.envelope,
          expiresAt: DateTime.toDateUtc(expiresAt),
        })
        .onConflictDoNothing()
        .returning(),
    );

    if (created) return Result.SwapDraft({ terms, currentSequence, request });

    const [existing] = yield* stored(
      db
        .select()
        .from(swaps)
        .where(
          and(eq(swaps.network, network), eq(swaps.draft, draft.envelope)),
        ),
    );

    if (!existing || existing.hash) return Result.SwapMismatch();

    const original = Schema.decodeSync(TermsJson)(existing.terms);

    return sameSwapTerms(original, { ...terms, route: original.route })
      ? Result.SwapDraft({ terms: original, currentSequence, request })
      : Result.SwapMismatch();
  }, Effect.catchCause(concealFailure));

  const authorize = (terms: SwapTerms, sealed: Sealed, admit: Admission) =>
    db
      .transaction((tx) =>
        Effect.gen(function* () {
          const { wallet, route } = terms;
          yield* tx.execute(walletLock(wallet));
          const [current] = yield* tx.select().from(swaps).where(byId(route));

          if (!current) return Result.SwapExpired();

          if (current.hash) return current;

          const [owner] = yield* tx
            .select({ status: wallets.status })
            .from(wallets)
            .where(
              and(eq(wallets.network, network), eq(wallets.address, wallet)),
            );

          if (owner?.status !== "active") return new NotOpened();

          const [paying] = yield* tx
            .select({ id: transfers.id })
            .from(transfers)
            .where(
              and(
                eq(transfers.network, network),
                eq(transfers.sender, wallet),
                eq(transfers.status, "authorized"),
              ),
            );

          const [changing] = yield* tx
            .select({ id: assetOrders.id })
            .from(assetOrders)
            .where(
              and(
                eq(assetOrders.network, network),
                eq(assetOrders.wallet, wallet),
                eq(assetOrders.status, "authorized"),
              ),
            );

          if (paying || changing || (yield* swapInFlight(tx, wallet))[0])
            return new SlotOccupied();
          const now = yield* DateTime.now;

          const [written] = yield* tx
            .update(swaps)
            .set({ hash: sealed.hash, envelope: sealed.envelope })
            .where(
              and(
                byId(route),
                isNull(swaps.hash),
                gt(
                  swaps.expiresAt,
                  DateTime.toDateUtc(
                    DateTime.add(now, { seconds: approvalMargin }),
                  ),
                ),
              ),
            )
            .returning();

          if (!written) return Result.SwapExpired();
          yield* admit(tx, "optional");

          return written;
        }),
      )
      .pipe(orSponsorshipUnavailable, stored);

  const accept = Effect.fn("Wallet.acceptSwap")(function* (
    row: Row,
    terms: SwapTerms,
    approval: Option.Option<Approval>,
  ) {
    const request = new SigningRequest({
      envelope: UnsignedEnvelope.make(row.draft),
      expiresAt: DateTime.makeUnsafe(row.expiresAt),
    });

    if (!(yield* live(request))) return Result.SwapExpired();

    if (Option.isNone(approval)) return Result.SwapMismatch();
    const account = yield* state(terms.wallet);

    if (!account) return new NotOpened();

    const qualified = yield* qualifySwap(account.holdings, terms).pipe(
      Effect.provideService(HttpClient.HttpClient, client),
    );

    if (!isQualified(qualified)) return qualified;

    const signed = yield* ifApproved(
      chain.seal(request, approval.value, terms.wallet, {
        terms,
        currentSequence: account.currentSequence,
      }),
    );

    if (!(yield* live(request))) return Result.SwapExpired();

    if (Option.isNone(signed)) return Result.SwapMismatch();

    return yield* authorize(
      terms,
      signed.value,
      yield* sponsorship.admission(`swap:${terms.route}`, signed.value),
    );
  });

  const swap = Effect.fn("Wallet.swap")(function* (
    reviewed: SwapTerms,
    approval: Option.Option<Approval>,
  ) {
    const row = yield* find(reviewed.route);

    if (!row) return Result.SwapMismatch();
    const terms = Schema.decodeSync(TermsJson)(row.terms);

    if (!sameSwapTerms(terms, reviewed)) return Result.SwapMismatch();

    if (row.hash) return yield* reconcile(row);

    const admitted = yield* accept(row, terms, approval);

    if ("_tag" in admitted) {
      const latest = yield* find(row.id);

      return latest?.hash ? yield* reconcile(latest) : admitted;
    }

    yield* announce(new ReconcileSwap({ id: terms.route }));

    return yield* reconcile(admitted);
  }, Effect.catchCause(concealFailure));

  const swapFunds = Effect.fn("Wallet.swapFunds")(function* (
    wallet: AccountAddress,
  ) {
    const account = yield* state(wallet);

    if (!account) return new NotOpened();

    const [unresolved] = yield* stored(swapInFlight(db, wallet));

    return SwapFunds.make({
      balances: spendableFunds(account.holdings),
      unresolved: Option.fromNullishOr(unresolved?.id),
    });
  }, Effect.catchCause(concealFailure));

  const swapReceipt = Effect.fn("Wallet.swapReceipt")(function* (
    wallet: AccountAddress,
    route: string,
  ) {
    const row = yield* find(route);

    if (row?.wallet !== wallet) return Result.SwapExpired();

    const now = yield* DateTime.now;

    const unsent =
      !row.hash &&
      DateTime.isLessThanOrEqualTo(DateTime.makeUnsafe(row.expiresAt), now);

    return SwapReceipt.make({
      terms: Schema.decodeSync(TermsJson)(row.terms),
      state: unsent ? Result.SwapExpired() : yield* reconcile(row),
    });
  }, Effect.catchCause(concealFailure));

  const stuck = (started: DateTime.Utc) =>
    stored(
      db
        .update(swaps)
        .set({ sweepCheckedAt: DateTime.toDateUtc(started) })
        .where(
          nextToCheck(
            and(
              pendingSwap,
              lte(swaps.expiresAt, stuckSince(started)),
              notCheckedSince(swaps.sweepCheckedAt, started),
            ),
            swaps.id,
            swaps.sweepCheckedAt,
          ),
        )
        .returning({ id: swaps.id }),
    );

  const prune = stored(
    DateTime.now.pipe(
      Effect.flatMap((now) =>
        db
          .delete(swaps)
          .where(
            and(
              eq(swaps.network, network),
              isNull(swaps.hash),
              lte(swaps.expiresAt, stuckSince(now)),
            ),
          ),
      ),
      Effect.asVoid,
    ),
  );

  const actions: SwapPort<ServerFailure> = {
    swapFunds,
    draftSwap,
    swap,
    swapReceipt,
  };

  return { ...actions, recover, stuck, prune };
});

export type SwapActions = Effect.Success<typeof swapFlow>;
