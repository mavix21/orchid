import { Database } from "@workspace/db";
import {
  type SQL,
  and,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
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
import { AccountAddress, SponsorshipUnavailable } from "../contract";
import { network } from "../record-network";
import {
  type SponsorshipCapacity,
  type SponsorshipCommitment,
  type UnreleasedCommitment,
  ledgerLag,
} from "./chain-sponsorship.server";
import type { Sealed } from "./chain-settlement.server";
import type { SponsorshipBudget } from "./sponsorship-limits.server";
import { type StoreFailure, stored } from "./store-failure.server";
import { sponsorshipCommitments } from "./tables.server";
import type { Transaction } from "./transaction.server";
import { unrecordedAuthorizations } from "./unrecorded-authorizations.server";

type NewSponsorship = "signup" | "optional";

export type Exposure = NewSponsorship | "protected";

export class SponsorshipRefused extends Data.TaggedError(
  "SponsorshipRefused",
) {}

type CommitmentReader = (envelope: string) => SponsorshipCommitment;

export interface ReconciledCapacity extends SponsorshipCapacity {
  readonly commitmentOf: CommitmentReader;
  readonly unrecorded: ReadonlyArray<UnreleasedCommitment>;
}

interface SponsorshipUse {
  readonly pendingReserves: bigint;
  readonly pendingFees: bigint;
  readonly admittedToday: bigint;
}

export interface SponsorshipRequest {
  readonly purpose: string;
  readonly sealed: Sealed;
  readonly commitment: SponsorshipCommitment;
  readonly opens: Option.Option<AccountAddress>;
}

const sponsorshipLock = sql`select pg_advisory_xact_lock(hashtextextended('sponsorship', 0))`;

const inNetwork = eq(sponsorshipCommitments.network, network);

const total = (
  amount:
    | typeof sponsorshipCommitments.fee
    | typeof sponsorshipCommitments.reserves
    | typeof sponsorshipCommitments.dailyReserves,
  when?: SQL,
) => sql<string>`coalesce(sum(${amount}) filter (where ${when}), 0)::text`;

const sponsorshipUse = Effect.fn("Sponsorships.use")(function* (
  executor: Pick<Database["Service"], "select">,
  {
    closedAt,
    concluded,
    released,
    commitmentOf,
    unrecorded: readBefore,
  }: ReconciledCapacity,
  admitting: Option.Option<Pick<SponsorshipRequest, "purpose" | "sealed">>,
) {
  const ledgerClosedAt = DateTime.toDateUtc(closedAt);

  const today = DateTime.toDateUtc(
    DateTime.startOf(yield* DateTime.now, "day"),
  );

  const pending = and(
    or(
      isNull(sponsorshipCommitments.releasedAt),
      gt(sponsorshipCommitments.releasedAt, ledgerClosedAt),
    ),
    notInArray(sponsorshipCommitments.hash, [...released]),
  );

  const promised = and(
    pending,
    Option.match(admitting, {
      onNone: () => undefined,
      onSome: ({ purpose }) =>
        or(
          ne(sponsorshipCommitments.purpose, purpose),
          isNotNull(sponsorshipCommitments.releasedAt),
        ),
    }),
  );

  const payable = and(
    pending,
    gte(sponsorshipCommitments.expiresAt, ledgerClosedAt),
    notInArray(sponsorshipCommitments.hash, [...concluded]),
  );

  const admittedToday = gte(sponsorshipCommitments.admittedAt, today);

  const [use] = yield* executor
    .select({
      pendingReserves: total(sponsorshipCommitments.reserves, promised),
      pendingFees: total(sponsorshipCommitments.fee, payable),
      admittedToday: total(sponsorshipCommitments.dailyReserves, admittedToday),
    })
    .from(sponsorshipCommitments)
    .where(and(inNetwork, or(pending, admittedToday)));

  const readNow = yield* unrecordedAuthorizations(
    executor,
    ledgerClosedAt,
    commitmentOf,
  );

  const settled = new Set(concluded);

  const unrecorded = [
    ...new Map(
      [...readBefore, ...readNow].map((read) => [read.id, read]),
    ).values(),
  ].filter(
    ({ id }) =>
      !settled.has(id) &&
      !Option.exists(admitting, ({ sealed }) => sealed.hash === id),
  );

  return {
    pendingReserves: unrecorded.reduce(
      (sum, { reserves }) => sum + BigInt(reserves),
      BigInt(use?.pendingReserves ?? 0),
    ),
    pendingFees: unrecorded.reduce(
      (sum, { fee }) => sum + fee,
      BigInt(use?.pendingFees ?? 0),
    ),
    admittedToday: BigInt(use?.admittedToday ?? 0),
  };
});

type BudgetLimit = "dailyLimit" | "outstandingCapacity" | "redemptionFloor";

const refused = (
  reason: BudgetLimit | "paused" | "reserveSponsor" | "feePayer",
) =>
  Effect.logWarning("Sponsorship refused", { reason }).pipe(
    Effect.andThen(new SponsorshipRefused()),
  );

const projectedUse = (
  reserves: number,
  use: SponsorshipUse,
  capacity: SponsorshipCapacity,
) => {
  const { baseReserve } = capacity;
  const needed = BigInt(reserves) * baseReserve;
  const pending = use.pendingReserves * baseReserve;

  return {
    daily: use.admittedToday * baseReserve + needed,
    outstanding: capacity.outstanding + pending + needed,
    available: capacity.unlocked - pending - needed,
  };
};

const checkReserves = (
  exposure: Exposure,
  { daily, outstanding, available }: ReturnType<typeof projectedUse>,
  budget: SponsorshipBudget,
): Effect.Effect<void, SponsorshipRefused> => {
  if (exposure !== "protected" && budget.newSponsorship === "paused")
    return refused("paused");

  if (available < 0n) return refused("reserveSponsor");

  if (exposure !== "optional") return Effect.void;

  if (daily > budget.daily) return refused("dailyLimit");

  if (outstanding > budget.outstanding) return refused("outstandingCapacity");

  if (available < budget.redemptionFloor) return refused("redemptionFloor");

  return Effect.void;
};

const warnSignupLimits = (
  { daily, outstanding, available }: ReturnType<typeof projectedUse>,
  budget: SponsorshipBudget,
) => {
  const limits: BudgetLimit[] = [];

  if (daily >= budget.daily) limits.push("dailyLimit");

  if (outstanding >= budget.outstanding) limits.push("outstandingCapacity");

  if (available <= budget.redemptionFloor) limits.push("redemptionFloor");

  if (limits.length === 0) return Effect.void;

  return Effect.logWarning("Sign-up reached sponsorship limits", {
    limits,
    dailyStroops: daily.toString(),
    outstandingStroops: outstanding.toString(),
    availableStroops: available.toString(),
  });
};

const checkFee = (
  fee: bigint,
  use: SponsorshipUse,
  capacity: SponsorshipCapacity,
): Effect.Effect<void, SponsorshipRefused> =>
  capacity.feesUnlocked - use.pendingFees < fee
    ? refused("feePayer")
    : Effect.void;

const checkNew = Effect.fn("Sponsorships.checkNew")(function* (
  reserves: number,
  exposure: NewSponsorship,
  capacity: ReconciledCapacity,
  budget: SponsorshipBudget,
) {
  const db = yield* Database;
  const use = yield* sponsorshipUse(db, capacity, Option.none());

  yield* checkReserves(exposure, projectedUse(reserves, use, capacity), budget);

  if (capacity.feesUnlocked <= use.pendingFees)
    return yield* refused("feePayer");
});

export const reserveSponsorship = Effect.fn("Sponsorships.reserve")(function* (
  tx: Transaction,
  { purpose, sealed, commitment, opens }: SponsorshipRequest,
  exposure: Exposure,
  capacity: ReconciledCapacity,
  budget: SponsorshipBudget,
) {
  yield* tx.execute(sponsorshipLock);

  const promise = and(
    inNetwork,
    eq(sponsorshipCommitments.purpose, purpose),
    isNull(sponsorshipCommitments.releasedAt),
    gt(sponsorshipCommitments.reserves, 0),
  );

  const [held] = yield* tx
    .select({ reserves: sponsorshipCommitments.reserves })
    .from(sponsorshipCommitments)
    .where(promise)
    .for("update");

  const use = yield* sponsorshipUse(
    tx,
    capacity,
    Option.some({ purpose, sealed }),
  );

  const projected = projectedUse(commitment.reserves, use, capacity);

  const locksReserves = commitment.reserves > 0;

  if (locksReserves && (!held || held.reserves < commitment.reserves))
    yield* checkReserves(exposure, projected, budget);

  yield* checkFee(commitment.fee, use, capacity);

  if (!locksReserves) return;

  if (held)
    yield* tx
      .update(sponsorshipCommitments)
      .set({ reserves: 0, opens: null })
      .where(promise);

  yield* tx
    .insert(sponsorshipCommitments)
    .values({
      network,
      purpose,
      hash: sealed.hash,
      reserves: Math.max(held?.reserves ?? 0, commitment.reserves),
      dailyReserves: exposure === "protected" ? 0 : commitment.reserves,
      fee: commitment.fee,
      source: commitment.source,
      sequence: commitment.sequence,
      expiresAt: DateTime.toDateUtc(sealed.expiresAt),
      opens: Option.getOrNull(opens),
      admittedAt: DateTime.toDateUtc(yield* DateTime.now),
    })
    .onConflictDoUpdate({
      target: [sponsorshipCommitments.network, sponsorshipCommitments.hash],
      set: { releasedAt: null },
    });

  if (exposure === "signup") yield* warnSignupLimits(projected, budget);
});

export type Admission = (
  tx: Transaction,
  exposure: Exposure,
) => ReturnType<typeof reserveSponsorship>;

export const orSponsorshipUnavailable = <A, E, R>(
  program: Effect.Effect<A, E | SponsorshipRefused, R>,
): Effect.Effect<A | SponsorshipUnavailable, E, R> =>
  Effect.catchTag(program, "SponsorshipRefused", () =>
    Effect.succeed(new SponsorshipUnavailable()),
  );

const optionalAddress = Schema.OptionFromNullOr(AccountAddress);

export const unreleasedCommitments = (
  executor: Pick<Database["Service"], "select">,
) =>
  executor
    .select({
      id: sponsorshipCommitments.hash,
      reserves: sponsorshipCommitments.reserves,
      fee: sponsorshipCommitments.fee,
      source: sponsorshipCommitments.source,
      sequence: sponsorshipCommitments.sequence,
      expiresAt: sponsorshipCommitments.expiresAt,
      opens: sponsorshipCommitments.opens,
    })
    .from(sponsorshipCommitments)
    .where(and(inNetwork, isNull(sponsorshipCommitments.releasedAt)))
    .pipe(
      Effect.map((rows) =>
        rows.map((row): UnreleasedCommitment => ({
          ...row,
          source: Schema.decodeSync(AccountAddress)(row.source),
          expiresAt: DateTime.makeUnsafe(row.expiresAt),
          opens: Schema.decodeSync(optionalAddress)(row.opens),
        })),
      ),
    );

export class Sponsorships extends Context.Service<
  Sponsorships,
  {
    readonly unreleased: Effect.Effect<
      ReadonlyArray<UnreleasedCommitment>,
      StoreFailure
    >;
    release(
      hashes: ReadonlyArray<string>,
      ledgerClosedAt: DateTime.Utc,
    ): Effect.Effect<void, StoreFailure>;
    unrecorded(
      commitmentOf: CommitmentReader,
    ): Effect.Effect<ReadonlyArray<UnreleasedCommitment>, StoreFailure>;
    checkNew(
      reserves: number,
      exposure: NewSponsorship,
      capacity: ReconciledCapacity,
      budget: SponsorshipBudget,
    ): Effect.Effect<Option.Option<SponsorshipUnavailable>, StoreFailure>;
  }
>()("@workspace/wallet/server/Sponsorships") {
  static readonly layer = Layer.effect(
    Sponsorships,
    Effect.gen(function* () {
      const db = yield* Database;

      return Sponsorships.of({
        unreleased: stored(unreleasedCommitments(db)),
        unrecorded: (commitmentOf) =>
          stored(
            Effect.flatMap(DateTime.now, (now) =>
              unrecordedAuthorizations(
                db,
                DateTime.toDateUtc(DateTime.subtractDuration(now, ledgerLag)),
                commitmentOf,
              ),
            ),
          ),
        release: (hashes, ledgerClosedAt) =>
          hashes.length === 0
            ? Effect.void
            : stored(
                db
                  .update(sponsorshipCommitments)
                  .set({ releasedAt: DateTime.toDateUtc(ledgerClosedAt) })
                  .where(
                    and(
                      inNetwork,
                      inArray(
                        sponsorshipCommitments.hash,
                        db
                          .select({ hash: sponsorshipCommitments.hash })
                          .from(sponsorshipCommitments)
                          .where(
                            and(
                              inNetwork,
                              inArray(sponsorshipCommitments.hash, [...hashes]),
                              isNull(sponsorshipCommitments.releasedAt),
                            ),
                          )
                          .for("update", { skipLocked: true }),
                      ),
                    ),
                  )
                  .pipe(Effect.asVoid),
              ),
        checkNew: (reserves, exposure, capacity, budget) =>
          stored(
            checkNew(reserves, exposure, capacity, budget).pipe(
              Effect.as(Option.none<SponsorshipUnavailable>()),
              Effect.catchTag("SponsorshipRefused", () =>
                Effect.succeed(Option.some(new SponsorshipUnavailable())),
              ),
              Effect.provideService(Database, db),
            ),
          ),
      });
    }),
  );
}
