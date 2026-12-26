import { Database } from "@workspace/db";
import {
  type SQL,
  and,
  eq,
  gt,
  gte,
  inArray,
  isNull,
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

export type Exposure = "new" | "protected";

export class SponsorshipRefused extends Data.TaggedError(
  "SponsorshipRefused",
) {}

export interface SponsorshipUse {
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
    | typeof sponsorshipCommitments.reserves,
  when?: SQL,
) => sql<string>`coalesce(sum(${amount}) filter (where ${when}), 0)::text`;

const sponsorshipUse = Effect.fn("Sponsorships.use")(function* (
  executor: Pick<Database["Service"], "select">,
  ledgerClosedAt: DateTime.Utc,
) {
  const today = DateTime.toDateUtc(
    DateTime.startOf(yield* DateTime.now, "day"),
  );

  const pending = or(
    isNull(sponsorshipCommitments.releasedAt),
    gt(sponsorshipCommitments.releasedAt, DateTime.toDateUtc(ledgerClosedAt)),
  );

  const admittedToday = and(
    eq(sponsorshipCommitments.exposure, "new"),
    gte(sponsorshipCommitments.admittedAt, today),
  );

  const [use] = yield* executor
    .select({
      pendingReserves: total(sponsorshipCommitments.reserves, pending),
      pendingFees: total(sponsorshipCommitments.fee, pending),
      admittedToday: total(sponsorshipCommitments.reserves, admittedToday),
    })
    .from(sponsorshipCommitments)
    .where(and(inNetwork, or(pending, admittedToday)));

  return {
    pendingReserves: BigInt(use?.pendingReserves ?? 0),
    pendingFees: BigInt(use?.pendingFees ?? 0),
    admittedToday: BigInt(use?.admittedToday ?? 0),
  };
});

export const checkSponsorship = (
  {
    reserves,
    fee,
    exposure,
  }: Pick<SponsorshipCommitment, "reserves" | "fee"> & {
    readonly exposure: Exposure;
  },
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

  if (capacity.feesUnlocked - use.pendingFees < fee) return refused("feePayer");

  return Effect.void;
};

export const reserveSponsorship = Effect.fn("Sponsorships.reserve")(function* (
  tx: Transaction,
  { purpose, sealed, commitment, opens }: SponsorshipRequest,
  exposure: Exposure,
  capacity: SponsorshipCapacity,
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

  if (!held || held.reserves < commitment.reserves)
    yield* checkSponsorship(
      { ...commitment, exposure },
      yield* sponsorshipUse(tx, capacity.closedAt),
      capacity,
      budget,
    );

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
      exposure,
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
    use(
      ledgerClosedAt: DateTime.Utc,
    ): Effect.Effect<SponsorshipUse, StoreFailure>;
  }
>()("@workspace/wallet/server/Sponsorships") {
  static readonly layer = Layer.effect(
    Sponsorships,
    Effect.gen(function* () {
      const db = yield* Database;
      const optionalAddress = Schema.OptionFromNullOr(AccountAddress);

      return Sponsorships.of({
        unreleased: stored(
          db
            .select({
              hash: sponsorshipCommitments.hash,
              source: sponsorshipCommitments.source,
              sequence: sponsorshipCommitments.sequence,
              expiresAt: sponsorshipCommitments.expiresAt,
              opens: sponsorshipCommitments.opens,
            })
            .from(sponsorshipCommitments)
            .where(and(inNetwork, isNull(sponsorshipCommitments.releasedAt)))
            .pipe(
              Effect.map((rows) =>
                rows.map((row) => ({
                  ...row,
                  source: Schema.decodeSync(AccountAddress)(row.source),
                  expiresAt: DateTime.makeUnsafe(row.expiresAt),
                  opens: Schema.decodeSync(optionalAddress)(row.opens),
                })),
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
        use: (ledgerClosedAt) => stored(sponsorshipUse(db, ledgerClosedAt)),
      });
    }),
  );
}
