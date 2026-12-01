import * as Effect from "effect/Effect";

import { bodyWithin } from "@/agent/http/bounded-body.server";
import { mcpPath } from "@/agent/mcp-path";

import { admitsCaller } from "./caller-admission.server";
import { type ProtocolTarget, tokenPath } from "./connect-paths";

export const tokenByteLimit = 16_384;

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
    Effect.catchTags({
      RateLimited: () => Effect.fail(429),
      ServiceFailed: () => Effect.fail(503),
    }),
    Effect.andThen(
      target === tokenPath ? boundedToken(request) : Effect.succeed(request),
    ),
  );
};
