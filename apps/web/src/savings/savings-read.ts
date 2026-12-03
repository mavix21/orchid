import {
  type ActivateSavingsOutcome,
  type SavingsActivationOutcome,
  type WalletUnavailable,
  type YieldAvailability,
  YieldRouteVerified,
} from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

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

export const activateSavings: Effect.Effect<ActivateSavingsOutcome> =
  savingsEffects.activate();
