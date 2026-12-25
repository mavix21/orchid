import { env } from "cloudflare:workers";
import {
  type AccountAddress,
  RateLimited,
  type ServerFailure,
} from "@workspace/wallet";
import { AgentWallets, concealFailure } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { admits } from "../server/rate-limits.server";
import { requestWalletLayer } from "../server/wallet.server";
import { BoundWallet } from "./operations/bound-wallet.server";

export type BindConnectedApp = (
  address: AccountAddress,
) => Layer.Layer<BoundWallet, ServerFailure>;

export const connectedAppWalletLayer: BindConnectedApp = (address) =>
  Layer.effect(
    BoundWallet,
    Effect.gen(function* () {
      if (!(yield* admits(env.CONNECTED_APP_RATE_LIMITER, address, false)))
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
