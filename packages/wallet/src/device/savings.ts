import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  type ActivateSavingsStep,
  SavingsActivationPending,
  type SavingsActivationStep,
  SavingsNotActivated,
  type SavingsPort,
  type WalletUnavailable,
} from "../contract";
import {
  type NetworkProfile,
  networkProfile,
} from "../contract/network-profile";
import type { KeyStore, SealedDevice } from "./key-store";
import { NoWallet, UnsupportedDevice } from "./outcomes";
import { pollSchedule } from "./polling";
import { loadFromServer } from "./reaching";
import type { ApprovalWithheld } from "./reviewed-approval";

export type SavingsActivationOutcome =
  | SavingsActivationStep
  | NoWallet
  | UnsupportedDevice
  | WalletUnavailable;

export type ActivateSavingsOutcome =
  | ActivateSavingsStep
  | SavingsActivationOutcome
  | ApprovalWithheld
  | UnsupportedDevice
  | WalletUnavailable;

export interface SavingsEffects {
  activation(): Effect.Effect<SavingsActivationOutcome>;
  activate(): Effect.Effect<ActivateSavingsOutcome>;
}

export function makeSavingsEffects(
  port: SavingsPort,
  keyStore: KeyStore,
  device?: SealedDevice,
  profile: NetworkProfile = networkProfile,
): SavingsEffects {
  const activation = Effect.fn("Device.savingsActivation")(function* () {
    const saved = yield* keyStore.readPublic();

    if (Option.isNone(saved)) return new NoWallet();

    const { address, savingsAccount } = saved.value;

    if (savingsAccount === undefined) return new SavingsNotActivated();

    return yield* port.activation(address, savingsAccount);
  });

  const activate = Effect.fn("Device.activate")(function* () {
    if (device === undefined) return new UnsupportedDevice();

    const signing = yield* loadFromServer(() => import("./savings-activation"));

    return yield* signing.activateSavings(port, device, profile);
  });

  const readActivation = (): Effect.Effect<SavingsActivationOutcome> =>
    activation().pipe(
      Effect.catchTag("KeyStoreUnavailable", () =>
        Effect.succeed(new UnsupportedDevice()),
      ),
      Effect.catch((failure) => Effect.succeed(failure)),
    );

  const confirmed = readActivation().pipe(
    Effect.repeat({
      schedule: pollSchedule<SavingsActivationOutcome>(
        (current) => current instanceof SavingsNotActivated,
        () => true,
      ),
    }),
  );

  return {
    activation: readActivation,
    activate: () =>
      activate().pipe(
        Effect.catchTags({
          KeyStoreUnavailable: () => Effect.succeed(new UnsupportedDevice()),
          CorruptDeviceWallet: (damaged) => Effect.succeed(damaged),
        }),
        Effect.catch((failure) => Effect.succeed(failure)),
        Effect.flatMap((outcome): Effect.Effect<ActivateSavingsOutcome> =>
          outcome instanceof SavingsActivationPending
            ? confirmed
            : Effect.succeed(outcome),
        ),
      ),
  };
}
