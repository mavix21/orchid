import { Database } from "@workspace/db";
import {
  type AccountAddress,
  type HumanCheckToken,
  type LedgerUnreachable,
  RateLimited,
  ServiceFailed,
  type SessionRequired,
} from "@workspace/wallet";
import { HumanCheck } from "@workspace/wallet/server";
import { eq, sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Response from "effect/ai/Response";
import {
  dailySpendMicrodollars,
  roundSpendCeiling,
  roundSpendOf,
  turnSpendCeiling,
} from "./agent-spend.server";
import { agentSpend, agentTurns } from "./agent-tables.server";
import type { BoundWallet } from "./operations/bound-wallet.server";

export const agentTurnsPerDay = 100;

export class HumanCheckRequired extends Schema.TaggedError<HumanCheckRequired>()(
  "HumanCheckRequired",
  {},
) {}

export class SpendExhausted extends Schema.TaggedError<SpendExhausted>()(
  "SpendExhausted",
  {},
) {}

export type AdmissionRefusal =
  | RateLimited
  | HumanCheckRequired
  | SpendExhausted
  | ServiceFailed;

export type SessionFailure =
  | SessionRequired
  | AdmissionRefusal
  | LedgerUnreachable;

export class AssistantLimiter extends Context.Service<
  AssistantLimiter,
  { admitsTurn(address: AccountAddress): Effect.Effect<boolean> }
>()("@web/agent/AssistantLimiter") {}

export class TurnMeter extends Context.Service<
  TurnMeter,
  {
    record(usage: Response.Usage): Effect.Effect<void>;
    readonly failed: Effect.Effect<void>;
    readonly completed: Effect.Effect<void>;
  }
>()("@web/agent/TurnMeter") {}

interface Metered {
  readonly spent: number;
  readonly failed: boolean;
  readonly completed: boolean;
}

const settledSpend = ({ spent, failed, completed }: Metered) =>
  completed && !failed ? spent : spent + roundSpendCeiling;

export class TurnGate extends Context.Service<
  TurnGate,
  {
    admit(
      humanCheck: Option.Option<HumanCheckToken>,
    ): Effect.Effect<
      Context.Context<BoundWallet | TurnMeter>,
      SessionFailure,
      Scope.Scope
    >;
  }
>()("@web/agent/TurnGate") {}

const today = sql`(now() at time zone 'utc')::date`;

const storeUnavailable = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError(() =>
      Effect.logWarning("Assistant admission store unavailable"),
    ),
    Effect.mapError(() => new ServiceFailed()),
  );

export class AgentAdmission extends Context.Service<
  AgentAdmission,
  {
    admit(
      address: AccountAddress,
      humanCheck: Option.Option<HumanCheckToken>,
    ): Effect.Effect<TurnMeter["Service"], AdmissionRefusal, Scope.Scope>;
  }
>()("@web/agent/AgentAdmission") {
  static readonly layer = Layer.effect(
    AgentAdmission,
    Effect.gen(function* () {
      const db = yield* Database;
      const limiter = yield* AssistantLimiter;
      const humanCheck = yield* HumanCheck;

      const knownWallet = (address: AccountAddress) =>
        db
          .select({ address: agentTurns.address })
          .from(agentTurns)
          .where(eq(agentTurns.address, address))
          .limit(1)
          .pipe(
            Effect.map((rows) => rows.length > 0),
            storeUnavailable,
          );

      const passesHumanCheck = Effect.fn("AgentAdmission.passesHumanCheck")(
        function* (
          address: AccountAddress,
          token: Option.Option<HumanCheckToken>,
        ) {
          if (yield* knownWallet(address)) return;

          const verdict = yield* humanCheck.verify(token).pipe(
            Effect.tapError(() =>
              Effect.logWarning("Assistant human check unavailable"),
            ),
            Effect.mapError(() => new ServiceFailed()),
          );

          if (Option.isSome(verdict)) return yield* new HumanCheckRequired();
        },
      );

      const withinDailyCap = (address: AccountAddress) =>
        db
          .insert(agentTurns)
          .values({ address, day: today, turns: 1 })
          .onConflictDoUpdate({
            target: agentTurns.address,
            set: {
              day: today,
              turns: sql`case when ${agentTurns.day} = ${today} then ${agentTurns.turns} + 1 else 1 end`,
            },
            setWhere: sql`${agentTurns.day} <> ${today} or ${agentTurns.turns} < ${agentTurnsPerDay}`,
          })
          .returning({ turns: agentTurns.turns })
          .pipe(
            Effect.map((counted) => counted.length > 0),
            storeUnavailable,
          );

      const reserveTurn = db
        .insert(agentSpend)
        .values({ day: today, reservedMicrodollars: turnSpendCeiling })
        .onConflictDoUpdate({
          target: agentSpend.day,
          set: {
            reservedMicrodollars: sql`${agentSpend.reservedMicrodollars} + ${turnSpendCeiling}`,
          },
          setWhere: sql`${agentSpend.reservedMicrodollars} + ${turnSpendCeiling} <= ${dailySpendMicrodollars}`,
        })
        .returning({ day: agentSpend.day })
        .pipe(
          Effect.map((reserved) => Option.fromNullishOr(reserved.at(0)?.day)),
          storeUnavailable,
        );

      const settleTurn = (day: string, spent: number) =>
        db
          .update(agentSpend)
          .set({
            reservedMicrodollars: sql`greatest(0, ${agentSpend.reservedMicrodollars} - ${turnSpendCeiling} + ${spent})`,
          })
          .where(eq(agentSpend.day, day))
          .pipe(
            Effect.asVoid,
            Effect.catch(() =>
              Effect.logWarning("Assistant spend left reserved"),
            ),
          );

      const meteredTurn = Effect.acquireRelease(
        Effect.gen(function* () {
          const day = yield* reserveTurn;

          if (Option.isNone(day)) {
            yield* Effect.logWarning("Assistant daily spend reached");

            return yield* new SpendExhausted();
          }

          return {
            day: day.value,
            metered: yield* Ref.make<Metered>({
              spent: 0,
              failed: false,
              completed: false,
            }),
          };
        }),
        ({ day, metered }) =>
          Effect.flatMap(Ref.get(metered), (turn) =>
            settleTurn(day, settledSpend(turn)),
          ),
      );

      const admit = Effect.fn("AgentAdmission.admit")(function* (
        address: AccountAddress,
        token: Option.Option<HumanCheckToken>,
      ) {
        if (!(yield* limiter.admitsTurn(address))) {
          yield* Effect.logWarning("Assistant rate limit reached");

          return yield* new RateLimited();
        }

        yield* passesHumanCheck(address, token);

        if (!(yield* withinDailyCap(address))) {
          yield* Effect.logWarning("Assistant daily turn limit reached");

          return yield* new RateLimited();
        }

        const { metered } = yield* meteredTurn;

        return TurnMeter.of({
          record: (usage) =>
            Ref.update(metered, (turn) => ({
              ...turn,
              spent: turn.spent + roundSpendOf(usage),
            })),
          failed: Ref.update(metered, (turn) => ({ ...turn, failed: true })),
          completed: Ref.update(metered, (turn) => ({
            ...turn,
            completed: true,
          })),
        });
      });

      return AgentAdmission.of({ admit });
    }),
  );
}
