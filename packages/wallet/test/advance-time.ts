import * as Clock from "effect/Clock";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Latch from "effect/Latch";
import * as TestClock from "effect/testing/TestClock";

export const advanceAfter = <A, E, R>(
  started: Latch.Latch,
  delay: Duration.Input,
  run: Effect.Effect<A, E, R>,
) =>
  Clock.currentTimeMillis.pipe(
    Effect.flatMap((now) =>
      Effect.gen(function* () {
        yield* TestClock.setTime(now);
        const attempt = yield* Effect.forkChild(run);

        yield* started.await;
        yield* TestClock.adjust(delay);

        return yield* Fiber.join(attempt);
      }).pipe(Effect.provide(TestClock.layer())),
    ),
  );
