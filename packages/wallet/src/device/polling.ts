import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type * as Pull from "effect/Pull";
import * as Schedule from "effect/Schedule";

const settlementPauses = [3, 4, 5, 8].map((seconds) =>
  Duration.seconds(seconds),
);

const turnLimit = 12;

export const pollSchedule = <A>(
  shouldContinue: (turn: A) => boolean,
  shouldPause: (turn: A) => boolean,
): Schedule.Schedule<A, A> =>
  Schedule.fromStep(
    Effect.sync(() => {
      let turns = 0;
      let pauses = 0;

      return (
        _now: number,
        turn: A,
      ): Pull.Pull<[A, Duration.Duration], never, A> => {
        turns++;

        if (!shouldContinue(turn) || turns >= turnLimit)
          return Cause.done(turn);

        if (!shouldPause(turn)) return Effect.succeed([turn, Duration.zero]);

        const pause = settlementPauses[pauses++];

        return pause === undefined
          ? Cause.done(turn)
          : Effect.succeed([turn, pause]);
      };
    }),
  );
