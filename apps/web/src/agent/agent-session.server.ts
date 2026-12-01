import { env } from "cloudflare:workers";
import type { AccountAddress } from "@workspace/wallet";
import {
  AgentWallets,
  HumanCheck,
  Principal,
  concealFailure,
} from "@workspace/wallet/server";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import {
  grantIssuedSession,
  requestDatabaseLayer,
  requestSessionLayer,
  requestWalletLayer,
  walletSettingsLayer,
} from "../server/wallet.server";
import {
  AgentAdmission,
  AssistantLimiter,
  HumanCheckRequired,
  type SessionFailure,
  SpendExhausted,
  TurnGate,
  TurnMeter,
} from "./agent-admission.server";
import { BoundWallet } from "./operations/bound-wallet.server";

const assistantLimiterLayer = Layer.suspend(() =>
  Layer.succeed(AssistantLimiter, {
    admitsTurn: (address) =>
      Effect.tryPromise(() =>
        env.AGENT_RATE_LIMITER.limit({ key: address }),
      ).pipe(
        Effect.map((outcome) => outcome.success),
        Effect.catch(() =>
          Effect.logWarning("Assistant rate limiter unavailable").pipe(
            Effect.as(false),
          ),
        ),
      ),
  }),
);

const admissionLayer = AgentAdmission.layer.pipe(
  Layer.provide(assistantLimiterLayer),
  Layer.provide(requestDatabaseLayer),
  Layer.provide(
    HumanCheck.layer.pipe(
      Layer.provide(walletSettingsLayer),
      Layer.provide(FetchHttpClient.layer),
    ),
  ),
);

const assistantRefusalOf = <E>(
  cause: Cause.Cause<E>,
): Effect.Effect<never, SessionFailure> => {
  const found = Cause.findError(cause);

  if (
    Result.isSuccess(found) &&
    (found.success instanceof HumanCheckRequired ||
      found.success instanceof SpendExhausted)
  )
    return Effect.fail(found.success);

  return concealFailure(cause);
};

export const turnGateLayer = (address: AccountAddress) =>
  Layer.effect(
    TurnGate,
    Effect.gen(function* () {
      yield* Principal.use((principal) => principal.recognises(address));
      yield* grantIssuedSession;

      const admission = yield* AgentAdmission;
      const wallet = (yield* AgentWallets).bind(address);

      return TurnGate.of({
        admit: (humanCheck) =>
          admission.admit(address, humanCheck).pipe(
            Effect.map((meter) =>
              Context.make(BoundWallet, wallet).pipe(
                Context.add(TurnMeter, meter),
              ),
            ),
            Effect.catchCause(assistantRefusalOf),
          ),
      });
    }),
  ).pipe(
    Layer.provide(admissionLayer),
    Layer.provide(AgentWallets.layer),
    Layer.provide(requestWalletLayer),
    Layer.provide(requestSessionLayer),
    Layer.catchCause((cause) =>
      Layer.effect(TurnGate, assistantRefusalOf(cause)),
    ),
  );
