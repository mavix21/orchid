import { RateLimited, ServiceFailed } from "@workspace/wallet";
import * as Effect from "effect/Effect";

export const admitsCaller = (
  request: Request,
  limiter: Pick<RateLimit, "limit">,
): Effect.Effect<void, RateLimited | ServiceFailed> =>
  Effect.tryPromise(() =>
    limiter.limit({
      key: `oauth:${request.headers.get("cf-connecting-ip") ?? "unknown"}`,
    }),
  ).pipe(
    Effect.tapError(() => Effect.logWarning("OAuth rate limiter unavailable")),
    Effect.mapError(() => new ServiceFailed()),
    Effect.flatMap(({ success }) =>
      success ? Effect.void : Effect.fail(new RateLimited()),
    ),
  );
