import { Keypair } from "@stellar/stellar-sdk";
import { Database, databaseLayer } from "@workspace/db";
import {
  AccountAddress,
  HumanCheckRefused,
  HumanCheckToken,
} from "@workspace/wallet";
import { HumanCheck } from "@workspace/wallet/server";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/effect-postgres/migrator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Response from "effect/ai/Response";
import { beforeAll, beforeEach, expect, it } from "vitest";

import {
  AgentAdmission,
  AssistantLimiter,
  type TurnMeter,
  agentTurnsPerDay,
} from "../src/agent/agent-admission.server";
import {
  dailySpendMicrodollars,
  roundSpendCeiling,
  turnSpendCeiling,
} from "../src/agent/agent-spend.server";

const dbLayer = databaseLayer({
  connectionString:
    "postgres://orchid:orchid-local@127.0.0.1:55433/wallet_test",
});

const admissionLayer = AgentAdmission.layer.pipe(
  Layer.provide(
    Layer.succeed(AssistantLimiter, { admitsTurn: () => Effect.succeed(true) }),
  ),
  Layer.provide(
    Layer.succeed(HumanCheck, {
      verify: (token) =>
        Effect.succeed(
          Option.isSome(token)
            ? Option.none()
            : Option.some(new HumanCheckRefused()),
        ),
    }),
  ),
  Layer.provideMerge(dbLayer),
);

const run = <A, E>(program: Effect.Effect<A, E, AgentAdmission | Database>) =>
  Effect.runPromise(program.pipe(Effect.provide(admissionLayer)));

const reserved = Database.use((db) =>
  db.execute<{ reserved: number }>(
    sql`select coalesce(sum("reservedMicrodollars"), 0)::int as reserved from agent_spend`,
  ),
).pipe(Effect.map((result) => result.rows.at(0)?.reserved));

const addressOf = () =>
  Schema.decodeSync(AccountAddress)(Keypair.random().publicKey());

const verified = Option.some(Schema.decodeSync(HumanCheckToken)("token"));

const admitted = (
  address: AccountAddress,
  humanCheck: Option.Option<HumanCheckToken> = verified,
) =>
  Effect.scoped(
    AgentAdmission.use((admission) =>
      admission.admit(address, humanCheck),
    ).pipe(Effect.flatMap((meter) => meter.completed)),
  ).pipe(
    Effect.as("admitted"),
    Effect.catch((refusal) => Effect.succeed(refusal._tag)),
  );

beforeAll(() =>
  run(
    Database.use((db) =>
      migrate(db, {
        migrationsFolder: `${import.meta.dirname}/../../../packages/wallet/drizzle`,
      }),
    ),
  ),
);

beforeEach(() =>
  run(Database.use((db) => db.execute(sql`truncate agent_turns, agent_spend`))),
);

it("asks a wallet's first turn for a human check and trusts it afterwards", async () => {
  const wallet = addressOf();

  expect(
    await run(
      Effect.all([
        admitted(wallet, Option.none()),
        admitted(wallet),
        admitted(wallet, Option.none()),
      ]),
    ),
  ).toEqual(["HumanCheckRequired", "admitted", "admitted"]);
});

it("stops a wallet's turns at the daily cap until the next day", async () => {
  const busy = addressOf();

  await run(Effect.repeat(admitted(busy), { times: agentTurnsPerDay - 1 }));

  expect(
    await run(
      Effect.gen(function* () {
        const capped = yield* admitted(busy);
        const other = yield* admitted(addressOf());

        yield* Database.use((db) =>
          db.execute(sql`update agent_turns set day = day - 1`),
        );

        return [capped, other, yield* admitted(busy)];
      }),
    ),
  ).toEqual(["RateLimited", "admitted", "admitted"]);
});

it("reserves a turn's ceiling, keeps what it spent plus a round when cut short or failed, and stops every wallet once the day's budget is reserved", async () => {
  const usage = new Response.Usage({
    inputTokens: { total: 1000 },
    outputTokens: { total: 100 },
  });

  const turn = (ending: (meter: TurnMeter["Service"]) => Effect.Effect<void>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const meter = yield* AgentAdmission.use((admission) =>
          admission.admit(addressOf(), verified),
        );

        yield* meter.record(usage);

        yield* ending(meter);

        return yield* reserved;
      }),
    );

  const roundSpent = 1000 * 4 + 100 * 20;

  expect(
    await run(
      Effect.gen(function* () {
        const during = yield* turn((meter) => meter.completed);
        const afterFinished = yield* reserved;

        yield* turn(() => Effect.void);

        const afterCut = yield* reserved;

        yield* turn((meter) => Effect.andThen(meter.failed, meter.completed));

        const afterFailed = yield* reserved;

        yield* Database.use((db) =>
          db.execute(
            sql`update agent_spend set "reservedMicrodollars" = ${dailySpendMicrodollars - turnSpendCeiling + 1}`,
          ),
        );

        return {
          during,
          afterFinished,
          afterCut,
          afterFailed,
          exhausted: yield* admitted(addressOf()),
        };
      }),
    ),
  ).toEqual({
    during: turnSpendCeiling,
    afterFinished: roundSpent,
    afterCut: roundSpent * 2 + roundSpendCeiling,
    afterFailed: roundSpent * 3 + roundSpendCeiling * 2,
    exhausted: "SpendExhausted",
  });
});
