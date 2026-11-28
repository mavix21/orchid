import { Database } from "@workspace/db";
import { sql } from "drizzle-orm";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import {
  type AccountAddress,
  type ActivityCursor,
  type ActivityStep,
  type AssessmentStep,
  type CheckedRecipient,
  type Overview,
  type PaymentLinksStep,
  RateLimited,
  type RecipientStep,
  type ServerFailure,
  type TransferIntent,
} from "../contract";
import { agentTurnsPerDay } from "../policy";
import { RateLimits } from "./RateLimits.server";
import { StoreFailure } from "./store-failure.server";
import { agentTurns } from "./tables.server";
import { Wallet } from "./Wallet.server";

export interface AgentWallet {
  readonly overview: Effect.Effect<Overview, ServerFailure>;
  readonly paymentLinks: Effect.Effect<PaymentLinksStep, ServerFailure>;
  activity(before?: ActivityCursor): Effect.Effect<ActivityStep, ServerFailure>;
  assess(intent: TransferIntent): Effect.Effect<AssessmentStep, ServerFailure>;
  checkRecipient(
    to: CheckedRecipient,
  ): Effect.Effect<RecipientStep, ServerFailure>;
}

const today = sql`(now() at time zone 'utc')::date`;

export class AgentWallets extends Context.Service<
  AgentWallets,
  {
    bind(address: AccountAddress): AgentWallet;
    admitTurn(
      address: AccountAddress,
    ): Effect.Effect<void, RateLimited | StoreFailure>;
  }
>()("@workspace/wallet/server/AgentWallets") {
  static readonly layer = Layer.effect(
    AgentWallets,
    Effect.gen(function* () {
      const wallet = yield* Wallet;
      const limits = yield* RateLimits;
      const db = yield* Database;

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
            Effect.map((spent) => spent.length > 0),
            Effect.mapError((cause) => new StoreFailure({ cause })),
          );

      const admitTurn = Effect.fn("AgentWallets.admitTurn")(function* (
        address: AccountAddress,
      ) {
        if (
          (yield* limits.admitsAgentTurn(address)) &&
          (yield* withinDailyCap(address))
        )
          return;

        yield* Effect.logWarning("Agent turn limit reached");

        return yield* new RateLimited();
      });

      return AgentWallets.of({
        bind: (address) => ({
          overview: wallet.overview(address),
          paymentLinks: wallet.paymentLinks(address),
          activity: (before) => wallet.activity(address, before),
          assess: (intent) => wallet.assess(address, intent),
          checkRecipient: wallet.checkRecipient,
        }),
        admitTurn,
      });
    }),
  );
}
