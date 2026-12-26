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
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AccountAddress, SponsorshipUnavailable } from "../contract";
import { network } from "../record-network";
import type {
  SponsorshipCapacity,
  SponsorshipCommitment,
  UnreleasedCommitment,
} from "./chain-sponsorship.server";
import type { Sealed } from "./chain-settlement.server";
import type { SponsorshipBudget } from "./sponsorship-limits.server";
import { type StoreFailure, stored } from "./store-failure.server";
import { sponsorshipCommitments } from "./tables.server";
import type { Transaction } from "./transaction.server";
import { unrecordedAuthorizations } from "./unrecorded-authorizations.server";

export type Exposure = "new" | "protected";

export class SponsorshipRefused extends Data.TaggedError(
  "SponsorshipRefused",
) {}

export interface ReconciledCapacity extends SponsorshipCapacity {
  readonly unrecorded: { readonly reserves: bigint; readonly fees: bigint };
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

const ledgerLag = Duration.minutes(1);

type UnrecordedAuthorization = Effect.Success<
  ReturnType<typeof unrecordedAuthorizations>
>[number];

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
  { closedAt, released, unrecorded }: ReconciledCapacity,
  replacing: Option.Option<string>,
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
    Option.match(replacing, {
      onNone: () => undefined,
      onSome: (purpose) =>
        or(
          ne(sponsorshipCommitments.purpose, purpose),
          isNotNull(sponsorshipCommitments.releasedAt),
        ),
    }),
  );

  const payable = and(
    pending,
    gte(sponsorshipCommitments.expiresAt, ledgerClosedAt),
  );

  const admittedToday = gte(sponsorshipCommitments.admittedAt, today);

  const [use] = yield* executor
    .select({
      pendingReserves: total(sponsorshipCommitments.reserves, pending),
      pendingFees: total(sponsorshipCommitments.fee, payable),
      admittedToday: total(sponsorshipCommitments.dailyReserves, admittedToday),
    })
    .from(sponsorshipCommitments)
    .where(and(inNetwork, or(pending, admittedToday)));

  return {
    pendingReserves: BigInt(use?.pendingReserves ?? 0) + unrecorded.reserves,
    pendingFees: BigInt(use?.pendingFees ?? 0) + unrecorded.fees,
    admittedToday: BigInt(use?.admittedToday ?? 0),
  };
});

const refused = (
  reason:
    | "paused"
    | "dailyLimit"
    | "outstandingCapacity"
    | "redemptionFloor"
    | "feePayer",
) =>
  Effect.logWarning("Sponsorship refused", { reason }).pipe(
    Effect.andThen(new SponsorshipRefused()),
  );

const checkReserves = (
  reserves: number,
  exposure: Exposure,
  use: SponsorshipUse,
  capacity: SponsorshipCapacity,
  budget: SponsorshipBudget,
): Effect.Effect<void, SponsorshipRefused> => {
  const { baseReserve } = capacity;
  const needed = BigInt(reserves) * baseReserve;
  const pending = use.pendingReserves * baseReserve;
  const underCap = budget.outstanding - capacity.outstanding - pending;
  const inHand = capacity.unlocked - pending;
  const remaining = (underCap < inHand ? underCap : inHand) - needed;

  if (exposure === "new" && budget.newSponsorship === "paused")
    return refused("paused");

  if (
    exposure === "new" &&
    use.admittedToday * baseReserve + needed > budget.daily
  )
    return refused("dailyLimit");

  if (remaining < 0n) return refused("outstandingCapacity");

  if (exposure === "new" && remaining < budget.redemptionFloor)
    return refused("redemptionFloor");

  return Effect.void;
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
  capacity: ReconciledCapacity,
  budget: SponsorshipBudget,
) {
  const db = yield* Database;
  const use = yield* sponsorshipUse(db, capacity, Option.none());

  yield* checkReserves(reserves, "new", use, capacity, budget);
  yield* checkFee(0n, use, capacity);
});

export const reserveSponsorship = Effect.fn("Sponsorships.reserve")(function* (
  tx: Transaction,
  { purpose, sealed, commitment, opens }: SponsorshipRequest,
  exposure: Exposure,
  capacity: ReconciledCapacity,
  budget: SponsorshipBudget,
) {
  yield* tx.execute(sponsorshipLock);

  const [held] = yield* tx
    .select({ reserves: sponsorshipCommitments.reserves })
    .from(sponsorshipCommitments)
    .where(
      and(
        inNetwork,
        eq(sponsorshipCommitments.purpose, purpose),
        isNull(sponsorshipCommitments.releasedAt),
      ),
    );

  const use = yield* sponsorshipUse(tx, capacity, Option.some(purpose));

  if (!held || held.reserves < commitment.reserves)
    yield* checkReserves(commitment.reserves, exposure, use, capacity, budget);

  yield* checkFee(commitment.fee, use, capacity);

  const attempt = {
    hash: sealed.hash,
    reserves: commitment.reserves,
    fee: commitment.fee,
    source: commitment.source,
    sequence: commitment.sequence,
    expiresAt: DateTime.toDateUtc(sealed.expiresAt),
    opens: Option.getOrNull(opens),
    releasedAt: null,
  };

  yield* tx
    .insert(sponsorshipCommitments)
    .values({
      ...attempt,
      purpose,
      network,
      dailyReserves: exposure === "new" ? commitment.reserves : 0,
      admittedAt: DateTime.toDateUtc(yield* DateTime.now),
    })
    .onConflictDoUpdate({
      target: [sponsorshipCommitments.network, sponsorshipCommitments.purpose],
      set: attempt,
    });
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
    readonly unrecorded: Effect.Effect<
      ReadonlyArray<UnrecordedAuthorization>,
      StoreFailure
    >;
    checkNew(
      reserves: number,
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
        unrecorded: stored(
          Effect.flatMap(DateTime.now, (now) =>
            unrecordedAuthorizations(
              db,
              DateTime.toDateUtc(DateTime.subtractDuration(now, ledgerLag)),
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
        checkNew: (reserves, capacity, budget) =>
          stored(
            checkNew(reserves, capacity, budget).pipe(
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
