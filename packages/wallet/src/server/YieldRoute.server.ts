import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpClient from "effect/http/HttpClient";
import {
  type YieldAvailability,
  YieldRouteDisabled,
  type YieldRouteFault,
  YieldRouteVerified,
} from "../contract";
import {
  type NetworkProfile,
  networkProfile,
} from "../contract/network-profile";
import { verifyRouteQuotes } from "../circle/route-quote.server";
import { verifyBaseRoute } from "../evm/yield-route.server";
import { stellarRpc } from "../stellar/ledger.server";
import {
  stellarRouteEndpoint,
  verifyStellarRoute,
} from "../stellar/yield-route.server";
import { validateRpcTimeout, validateRpcUrl } from "./rpc-settings.server";
import { WalletSettings } from "./settings.server";

const reported = (fault: YieldRouteFault) =>
  Effect.logWarning("Yield route unavailable", fault).pipe(Effect.as(fault));

export class YieldRoute extends Context.Service<
  YieldRoute,
  { readonly availability: Effect.Effect<YieldAvailability> }
>()("@workspace/wallet/server/YieldRoute") {
  static readonly layerFor = (profile: NetworkProfile) =>
    Layer.effect(
      YieldRoute,
      Effect.gen(function* () {
        const settings = yield* WalletSettings;
        const client = yield* HttpClient.HttpClient;
        const deadline = yield* validateRpcTimeout(settings.rpcTimeout);
        const rpcUrl = yield* validateRpcUrl(settings.rpcUrl);
        const rpc = stellarRpc(client, rpcUrl, deadline);
        const route = profile.yieldRoute;

        const verified = Effect.all(
          [
            verifyStellarRoute(rpc, profile),
            verifyBaseRoute(
              client,
              route.base,
              stellarRouteEndpoint(profile),
              deadline,
            ),
            verifyRouteQuotes(client, route, deadline),
          ],
          { concurrency: "unbounded" },
        ).pipe(
          Effect.map(
            ([, delegationImplementation]) =>
              new YieldRouteVerified({ delegationImplementation }),
          ),
          Effect.catch(reported),
        );

        return YieldRoute.of({
          availability: route.enabled
            ? verified
            : Effect.succeed(new YieldRouteDisabled()),
        });
      }),
    );

  static readonly layer = YieldRoute.layerFor(networkProfile);
}
