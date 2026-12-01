import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as McpProtocol from "effect/ai/McpProtocol";
import * as McpServer from "effect/ai/McpServer";
import * as HttpRouter from "effect/http/HttpRouter";
import type { AccountAddress, ServerFailure } from "@workspace/wallet";
import * as Match from "effect/Match";
import { ReadToolkit, readToolkitLayer } from "./agent-tools.server";
import { bodyWithin } from "../server/bounded-body.server";
import type { BindConnectedApp } from "./connected-app-wallet.server";
import { SessionWallet } from "./session-wallet.server";

export const mcpPath = "/api/mcp";

export const mcpByteLimit = 65_536;

export const answeredWith = (status: number) => new Response(null, { status });

const bindingStatusOf = (failure: ServerFailure) =>
  Match.value(failure).pipe(
    Match.tagsExhaustive({
      SessionRequired: () => 401,
      RateLimited: () => 429,
      ServiceFailed: () => 503,
      LedgerUnreachable: () => 503,
    }),
  );

const admitsOrigin = (request: Request, origins: ReadonlyArray<string>) => {
  const origin = request.headers.get("origin");

  return origin === null || origins.includes(origin);
};

export const servingMcp = (
  bindWallet: BindConnectedApp,
  allowedOrigins: () => ReadonlyArray<string>,
) => {
  const served = HttpRouter.toWebHandler(
    Layer.suspend(() =>
      McpServer.layerHttpRequestScoped({
        name: "Orchid",
        version: "0.0.1",
        path: mcpPath,
        protocols: [McpProtocol.v2026_07_28],
        allowedOrigins: allowedOrigins(),
        registrations: McpServer.toolkit(ReadToolkit).pipe(
          Layer.provide(readToolkitLayer),
        ),
      }),
    ),
  );

  return (request: Request, address: AccountAddress) =>
    Effect.runPromise(
      Effect.gen(function* () {
        if (request.method !== "POST") return yield* Effect.fail(405);

        if (!admitsOrigin(request, allowedOrigins()))
          return yield* Effect.fail(403);

        const wallet = yield* Layer.build(bindWallet(address)).pipe(
          Effect.mapError(bindingStatusOf),
        );

        const body = yield* bodyWithin(request, mcpByteLimit);

        const answer = yield* Effect.promise(() =>
          served.handler(
            new Request(request.url, {
              method: request.method,
              headers: request.headers,
              body,
            }),
            Context.make(SessionWallet, Context.get(wallet, SessionWallet)),
          ),
        );

        const sent = yield* Effect.promise(() => answer.arrayBuffer());

        return new Response(sent, {
          status: answer.status,
          headers: answer.headers,
        });
      }).pipe(
        Effect.scoped,
        Effect.catch((status) => Effect.succeed(answeredWith(status))),
        Effect.catchDefect((defect) =>
          Effect.logError("MCP request failed", defect).pipe(
            Effect.as(answeredWith(500)),
          ),
        ),
      ),
    );
};
