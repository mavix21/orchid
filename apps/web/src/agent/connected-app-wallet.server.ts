import { env } from "cloudflare:workers";
import {
  type AccountAddress,
  RateLimited,
  type ServerFailure,
} from "@workspace/wallet";
import { AgentWallets, concealFailure } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { requestWalletLayer } from "../server/wallet.server";
import { BoundWallet } from "./operations/bound-wallet.server";

export type BindConnectedApp = (
  address: AccountAddress,
) => Layer.Layer<BoundWallet, ServerFailure>;

const admitsConnectedAppCall = (address: AccountAddress) =>
  Effect.tryPromise(() =>
    env.CONNECTED_APP_RATE_LIMITER.limit({ key: address }),
  ).pipe(
    Effect.map((outcome) => outcome.success),
    Effect.catch(() =>
      Effect.logWarning("Connected app rate limiter unavailable").pipe(
        Effect.as(false),
      ),
    ),
  );

export const connectedAppWalletLayer: BindConnectedApp = (address) =>
  Layer.effect(
    BoundWallet,
    Effect.gen(function* () {
      if (!(yield* admitsConnectedAppCall(address)))
        return yield* new RateLimited();

      return (yield* AgentWallets).bind(address);
    }),
  ).pipe(
    Layer.provide(AgentWallets.layer),
    Layer.provide(requestWalletLayer),
    Layer.catchCause((cause) =>
      Layer.effect(BoundWallet, concealFailure(cause)),
    ),
  );
