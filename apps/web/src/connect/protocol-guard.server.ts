import * as Effect from "effect/Effect";

import { bodyWithin } from "@/agent/http/bounded-body.server";
import { mcpPath } from "@/agent/mcp-path";

import { type ProtocolTarget, tokenPath } from "./connect-paths";

export const tokenByteLimit = 16_384;

const admitsCaller = (
  request: Request,
  limiter: Pick<RateLimit, "limit">,
): Effect.Effect<void, number> =>
  Effect.tryPromise(() =>
    limiter.limit({
      key: `oauth:${request.headers.get("cf-connecting-ip") ?? "unknown"}`,
    }),
  ).pipe(
    Effect.tapError(() => Effect.logWarning("OAuth rate limiter unavailable")),
    Effect.mapError(() => 503),
    Effect.flatMap(({ success }) => (success ? Effect.void : Effect.fail(429))),
  );

const boundedToken = (request: Request) =>
  request.method === "POST"
    ? bodyWithin(request, tokenByteLimit).pipe(
        Effect.map(
          (body) =>
            new Request(request.url, {
              method: "POST",
              headers: request.headers,
              body,
            }),
        ),
      )
    : Effect.succeed(request);

export const guardedProtocol = (
  request: Request,
  target: ProtocolTarget,
  limiter: Pick<RateLimit, "limit">,
): Effect.Effect<Request, number> => {
  if (target === mcpPath) return Effect.succeed(request);

  return admitsCaller(request, limiter).pipe(
    Effect.andThen(
      target === tokenPath ? boundedToken(request) : Effect.succeed(request),
    ),
  );
};
