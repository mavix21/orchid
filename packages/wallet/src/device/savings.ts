import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  type ActivateSavingsStep,
  SavingsActivated,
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
import { settle } from "./settle";

export type SavingsActivationOutcome =
  | SavingsActivationStep
  | NoWallet
  | UnsupportedDevice
  | WalletUnavailable;

export type ActivateSavingsOutcome =
  | ActivateSavingsStep
  | SavingsActivationOutcome
  | ApprovalWithheld;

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
    settle(activation());

  const followed = (pending: SavingsActivationPending) =>
    readActivation().pipe(
      Effect.repeat({
        schedule: pollSchedule<SavingsActivationOutcome>(
          (current) => !(current instanceof SavingsActivated),
          () => true,
        ),
      }),
      Effect.map((current) =>
        current instanceof SavingsActivated &&
        current.account === pending.account
          ? current
          : pending,
      ),
    );

  return {
    activation: readActivation,
    activate: () =>
      settle(activate()).pipe(
        Effect.flatMap((outcome): Effect.Effect<ActivateSavingsOutcome> =>
          outcome instanceof SavingsActivationPending
            ? followed(outcome)
            : Effect.succeed(outcome),
        ),
      ),
  };
}
