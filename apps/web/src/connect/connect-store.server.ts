import * as Effect from "effect/Effect";
import { ServiceFailed } from "@workspace/wallet";

export const storeUnavailable = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.tapError((cause) =>
      Effect.logError("Connected app store unavailable", cause),
    ),
    Effect.mapError(() => new ServiceFailed()),
  );
