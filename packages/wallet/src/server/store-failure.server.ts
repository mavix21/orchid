import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class StoreFailure extends Schema.TaggedError<StoreFailure>()(
  "StoreFailure",
  {
    cause: Schema.Defect(),
  },
) {}

export const stored = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(Effect.mapError((cause) => new StoreFailure({ cause })));
