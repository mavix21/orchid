import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as HttpClientError from "effect/http/HttpClientError";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import { Chain } from "../src/server/Chain.server";
import { PayoutPartner } from "../src/server/PayoutPartner.server";
import { RateLimits } from "../src/server/RateLimits.server";
import { Wallet } from "../src/server/Wallet.server";
import {
  httpClientAnswering,
  jsonResponse,
  rpcMethod,
  testRpcUrl,
} from "./rpc-answering";
import { fakeHumanCheck, recordingQueue } from "./ledger-world";
import { settingsFor } from "./stellar-settings";
import { payoutCompletesAfter } from "./wallet-scenarios";

export const stellarWallet = (
  reply: (
    method: string,
    req: HttpClientRequest.HttpClientRequest,
  ) => Effect.Effect<Response, HttpClientError.HttpClientError>,
) =>
  Layer.fresh(Wallet.serviceLayer).pipe(
    Layer.provide(recordingQueue),
    Layer.provide(RateLimits.unlimited),
    Layer.provide(fakeHumanCheck),
    Layer.provide(Layer.fresh(Chain.layer)),
    Layer.provide(PayoutPartner.sandbox(payoutCompletesAfter)),
    Layer.provide(settingsFor(testRpcUrl)),
    Layer.provide(httpClientAnswering((req) => reply(rpcMethod(req), req))),
  );

export const stellarAnswering = (reply: (method: string) => string) =>
  stellarWallet((method) => Effect.succeed(jsonResponse(reply(method))));
