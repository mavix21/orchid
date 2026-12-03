import {
  type ActivateSavingsOutcome,
  SavingsActivated,
  type SavingsActivationOutcome,
  SavingsActivationPending,
  type WalletUnavailable,
  type YieldAvailability,
  YieldRouteVerified,
} from "@workspace/wallet";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";

import { savingsEffects } from "./savings-client";
import { savingsAvailability } from "./savings.functions";

export interface SavingsRead {
  readonly availability: YieldAvailability | WalletUnavailable;
  readonly activation: Option.Option<SavingsActivationOutcome>;
}

export const savingsRead: Effect.Effect<SavingsRead> = savingsAvailability.pipe(
  Effect.flatMap((availability): Effect.Effect<SavingsRead> =>
    availability instanceof YieldRouteVerified &&
    availability.delegationImplementation === "available"
      ? savingsEffects.activation().pipe(
          Effect.map((activation) => ({
            availability,
            activation: Option.some(activation),
          })),
        )
      : Effect.succeed({ availability, activation: Option.none() }),
  ),
);

const confirmationPolls = 20;

const confirmed = savingsEffects.activation().pipe(
  Effect.repeat({
    schedule: Schedule.spaced(Duration.seconds(3)),
    until: (current: SavingsActivationOutcome) =>
      current instanceof SavingsActivated,
    times: confirmationPolls,
  }),
);

export const activateSavings: Effect.Effect<
  ActivateSavingsOutcome | SavingsActivationOutcome
> = savingsEffects
  .activate()
  .pipe(
    Effect.flatMap(
      (
        outcome,
      ): Effect.Effect<ActivateSavingsOutcome | SavingsActivationOutcome> =>
        outcome instanceof SavingsActivationPending
          ? confirmed
          : Effect.succeed(outcome),
    ),
  );
