import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { WalletUnavailable } from "./failures";
import { AccountAddress } from "./identity";

export const EvmAddress = Schema.TemplateLiteral(["0x", Schema.String])
  .check(Schema.isPattern(/^0x[0-9a-fA-F]{40}$/u))
  .pipe(Schema.brand("EvmAddress"));

export type EvmAddress = typeof EvmAddress.Type;

const Hex = Schema.TemplateLiteral(["0x", Schema.String]);

const SignatureWord = Hex.check(Schema.isPattern(/^0x[0-9a-f]{64}$/u));

const AccountNonce = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

export class DelegationAuthorization extends Schema.Class<DelegationAuthorization>(
  "@workspace/wallet/DelegationAuthorization",
)({
  chainId: Schema.Int,
  address: EvmAddress,
  nonce: AccountNonce,
  yParity: Schema.Literals([0, 1]),
  r: SignatureWord,
  s: SignatureWord,
}) {}

export class SavingsActivation extends Schema.Class<SavingsActivation>(
  "@workspace/wallet/SavingsActivation",
)({
  account: EvmAddress,
  authorization: DelegationAuthorization,
  stellarExit: AccountAddress,
  deadline: Schema.Int,
  signature: Hex.check(Schema.isPattern(/^0x[0-9a-f]{130}$/u)),
}) {}

export class AuthorizationNonce extends Schema.TaggedClass<AuthorizationNonce>()(
  "AuthorizationNonce",
  { account: EvmAddress, nonce: AccountNonce },
) {}

export class SavingsActivated extends Schema.TaggedClass<SavingsActivated>()(
  "SavingsActivated",
  { account: EvmAddress },
) {}

export class SavingsNotActivated extends Schema.TaggedClass<SavingsNotActivated>()(
  "SavingsNotActivated",
  {},
) {}

export class SavingsActivationPending extends Schema.TaggedClass<SavingsActivationPending>()(
  "SavingsActivationPending",
  { account: EvmAddress },
) {}

export class SavingsActivationRefused extends Schema.TaggedClass<SavingsActivationRefused>()(
  "SavingsActivationRefused",
  {},
) {}

export const AuthorizationNonceStep = Schema.Union([
  AuthorizationNonce,
  SavingsActivated,
  SavingsActivationRefused,
]);

export type AuthorizationNonceStep = typeof AuthorizationNonceStep.Type;

export const ActivateSavingsStep = Schema.Union([
  SavingsActivated,
  SavingsActivationPending,
  SavingsActivationRefused,
]);

export type ActivateSavingsStep = typeof ActivateSavingsStep.Type;

export const SavingsActivationStep = Schema.Union([
  SavingsActivated,
  SavingsNotActivated,
]);

export type SavingsActivationStep = typeof SavingsActivationStep.Type;

export interface SavingsPort<E = WalletUnavailable> {
  authorizationNonce(
    address: AccountAddress,
    account: EvmAddress,
  ): Effect.Effect<AuthorizationNonceStep, E>;
  activate(
    activation: SavingsActivation,
  ): Effect.Effect<ActivateSavingsStep, E>;
  activation(
    address: AccountAddress,
    account: EvmAddress,
  ): Effect.Effect<SavingsActivationStep, E>;
}
