import * as Effect from "effect/Effect";
import { KeyStoreUnavailable } from "./key-store";
import { UnsupportedDevice } from "./outcomes";

export const networkOnly = <A, E>(program: Effect.Effect<A, E>) =>
  program.pipe(Effect.catch((failure) => Effect.succeed(failure)));

export const settle = <A, E>(program: Effect.Effect<A, E>) =>
  program.pipe(
    Effect.catchIf(
      (failure): failure is Extract<E, KeyStoreUnavailable> =>
        failure instanceof KeyStoreUnavailable,
      () => Effect.succeed(new UnsupportedDevice()),
    ),
    Effect.catch((failure) => Effect.succeed(failure)),
  );
