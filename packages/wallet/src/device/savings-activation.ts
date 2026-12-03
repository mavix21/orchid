import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  type AccountAddress,
  AuthorizationNonce,
  type EvmAddress,
  SavingsActivation,
  SavingsActivationRefused,
  type SavingsPort,
} from "../contract";
import type { NetworkProfile } from "../contract/network-profile";
import { activationWindowSeconds } from "../evm/savings-activation";
import {
  CorruptDeviceWallet,
  PublicDeviceWallet,
  type SealedDevice,
} from "./key-store";
import { DraftRejected, NoWallet } from "./outcomes";
import {
  Reserved,
  Signatures,
  type WithPhrase,
  approveReviewed,
} from "./reviewed-approval";
import { savingsAccountOf, signSavingsActivation } from "./savings-key";

interface ActivationIntent {
  readonly stellarExit: AccountAddress;
  readonly deadline: number;
}

export const rememberSavingsAccount = (
  device: SealedDevice,
  address: AccountAddress,
  account: EvmAddress,
) =>
  device.store.updatePublic((current) =>
    current.address === address && current.savingsAccount !== account
      ? Option.some(
          new PublicDeviceWallet({ ...current, savingsAccount: account }),
        )
      : Option.none(),
  );

export const activateSavings = Effect.fn("Device.activateSavings")(function* (
  port: SavingsPort,
  device: SealedDevice,
  profile: NetworkProfile,
) {
  const implementation = profile.yieldRoute.enabled
    ? profile.yieldRoute.base.delegationImplementation
    : Option.none();

  if (Option.isNone(implementation)) return new SavingsActivationRefused();

  const sealed = yield* device.store.readSealed();

  if (Option.isNone(sealed)) return new NoWallet();

  const record = sealed.value;
  const chainId = profile.yieldRoute.base.chainId;
  const now = yield* Clock.currentTimeMillis;

  const intent: ActivationIntent = {
    stellarExit: record.public.address,
    deadline: Math.floor(now / 1000) + activationWindowSeconds,
  };

  const sign = Effect.fn("Device.signSavingsActivation")(function* (
    [request]: readonly [ActivationIntent, ...Array<ActivationIntent>],
    withPhrase: WithPhrase,
  ) {
    const account = yield* withPhrase(savingsAccountOf);

    if (account instanceof CorruptDeviceWallet) return account;

    const nonce = yield* port.authorizationNonce(request.stellarExit, account);

    if (nonce instanceof SavingsActivationRefused) return nonce;

    if (nonce.account !== account) return new DraftRejected();

    if (!(nonce instanceof AuthorizationNonce)) {
      yield* rememberSavingsAccount(device, request.stellarExit, account);

      return nonce;
    }

    const activation = yield* withPhrase((phrase) =>
      signSavingsActivation(phrase, {
        chainId,
        implementation: implementation.value,
        stellarExit: request.stellarExit,
        deadline: request.deadline,
        authorizationNonce: nonce.nonce,
      }),
    );

    if (!(activation instanceof SavingsActivation)) return activation;

    return new Signatures({ approvals: [activation] });
  });

  return yield* approveReviewed(device, {
    record,
    requests: [intent],
    sign,
    holds: (wallet, request) =>
      Effect.succeed(wallet.address === request.stellarExit),
    reserve: (wallet) => Effect.succeed(new Reserved({ reservation: wallet })),
    unreserve: () => Effect.void,
    release: ([activation], wallet) =>
      rememberSavingsAccount(device, wallet.address, activation.account).pipe(
        Effect.andThen(port.activate(activation)),
        Effect.map((outcome) =>
          outcome instanceof SavingsActivationRefused ||
          outcome.account === activation.account
            ? outcome
            : new DraftRejected(),
        ),
      ),
  });
});
