import * as Effect from "effect/Effect";

const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]"]);

export const validateRpcUrl = (rpcUrl: string): Effect.Effect<string> =>
  Effect.gen(function* () {
    const parsed = yield* Effect.try(() => new URL(rpcUrl)).pipe(Effect.orDie);

    if (
      parsed.protocol !== "https:" &&
      !(parsed.protocol === "http:" && loopbackHosts.has(parsed.hostname))
    )
      return yield* Effect.die(
        new Error(
          "Stellar RPC URL must use HTTPS unless targeting a loopback host",
        ),
      );

    return rpcUrl;
  });
