import { secp256k1 } from "@noble/curves/secp256k1.js";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import { recoverAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { recoverAuthorizationAddress } from "viem/utils";
import {
  type AccountAddress,
  type ActivateSavingsStep,
  AuthorizationNonce,
  type AuthorizationNonceStep,
  type EvmAddress,
  LedgerUnreachable,
  type SavingsActivation,
  SavingsActivated,
  SavingsActivationPending,
  SavingsActivationRefused,
  type SavingsActivationStep,
  SavingsNotActivated,
} from "../contract";
import {
  type NetworkProfile,
  networkProfile,
} from "../contract/network-profile";
import {
  activationDigest,
  activationWindowSeconds,
} from "../evm/savings-activation";
import {
  type CallReverted,
  yieldAccountLedger,
} from "../evm/yield-account.server";
import { validateRpcTimeout } from "./rpc-settings.server";
import { WalletSettings } from "./settings.server";

export class YieldAccountSettings extends Context.Service<
  YieldAccountSettings,
  { readonly relayerSecret: Redacted.Redacted<`0x${string}`> }
>()("@workspace/wallet/server/YieldAccountSettings") {}

const RelayerSecret = Schema.TemplateLiteral(["0x", Schema.String]).check(
  Schema.isPattern(/^0x[0-9a-fA-F]{64}$/u),
);

export const relayerSecretFrom = (secret: string) =>
  Redacted.make(Schema.decodeUnknownSync(RelayerSecret)(secret));

const clockSkewSeconds = 60;

const ledgerFault = (fault: CallReverted) =>
  Effect.logWarning("Base RPC refused a yield account read", fault).pipe(
    Effect.andThen(Effect.fail(new LedgerUnreachable())),
  );

const sameAddress = (left: string, right: string) =>
  left.toLowerCase() === right.toLowerCase();

const halfCurveOrder = secp256k1.Point.CURVE().n / 2n;

const canonical = (s: `0x${string}`) => {
  const value = BigInt(s);

  return value > 0n && value <= halfCurveOrder;
};

const signedBy = (
  account: EvmAddress,
  recovering: () => Promise<string>,
): Effect.Effect<boolean> =>
  Effect.tryPromise(recovering).pipe(
    Effect.map((signer) => sameAddress(signer, account)),
    Effect.orElseSucceed(() => false),
  );

export class YieldAccounts extends Context.Service<
  YieldAccounts,
  {
    authorizationNonce(
      wallet: AccountAddress,
      account: EvmAddress,
    ): Effect.Effect<AuthorizationNonceStep, LedgerUnreachable>;
    activate(
      activation: SavingsActivation,
    ): Effect.Effect<ActivateSavingsStep, LedgerUnreachable>;
    activation(
      wallet: AccountAddress,
      account: EvmAddress,
    ): Effect.Effect<SavingsActivationStep, LedgerUnreachable>;
  }
>()("@workspace/wallet/server/YieldAccounts") {
  static readonly layerFor = (profile: NetworkProfile) =>
    Layer.effect(
      YieldAccounts,
      Effect.gen(function* () {
        const settings = yield* WalletSettings;
        const { relayerSecret } = yield* YieldAccountSettings;
        const client = yield* HttpClient.HttpClient;
        const deadline = yield* validateRpcTimeout(settings.rpcTimeout);
        const base = profile.yieldRoute.base;
        const ledger = yieldAccountLedger(client, base, deadline);

        const implementation = profile.yieldRoute.enabled
          ? base.delegationImplementation
          : Option.none();

        const standing = Effect.fn("YieldAccounts.standing")(function* (
          wallet: AccountAddress,
          account: EvmAddress,
        ) {
          if (Option.isNone(implementation))
            return new SavingsActivationRefused();

          const bound = yield* ledger
            .boundExitOf(account, implementation.value)
            .pipe(Effect.catchTag("CallReverted", ledgerFault));

          if (Option.isNone(bound)) return new SavingsNotActivated();

          return bound.value === wallet
            ? new SavingsActivated({ account })
            : new SavingsActivationRefused();
        });

        const authorizedByAccount = Effect.fn(
          "YieldAccounts.authorizedByAccount",
        )(function* (activation: SavingsActivation, delegate: EvmAddress) {
          const { account, authorization } = activation;
          const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);

          if (
            authorization.chainId !== base.chainId ||
            !sameAddress(authorization.address, delegate) ||
            activation.deadline <= now ||
            activation.deadline >
              now + activationWindowSeconds + clockSkewSeconds ||
            !canonical(authorization.s)
          )
            return false;

          const delegated = yield* signedBy(account, () =>
            recoverAuthorizationAddress({
              authorization: {
                chainId: authorization.chainId,
                address: authorization.address,
                nonce: authorization.nonce,
              },
              signature: authorization,
            }),
          );

          const activating = yield* signedBy(account, () =>
            recoverAddress({
              hash: activationDigest({
                chainId: base.chainId,
                account,
                implementation: delegate,
                stellarExit: activation.stellarExit,
                deadline: activation.deadline,
              }),
              signature: activation.signature,
            }),
          );

          return delegated && activating;
        });

        const authorizationNonce = Effect.fn(
          "YieldAccounts.authorizationNonce",
        )(function* (wallet: AccountAddress, account: EvmAddress) {
          const current = yield* standing(wallet, account);

          if (!(current instanceof SavingsNotActivated)) return current;

          return new AuthorizationNonce({
            account,
            nonce: yield* ledger
              .accountNonce(account)
              .pipe(Effect.catchTag("CallReverted", ledgerFault)),
          });
        });

        const activate = Effect.fn("YieldAccounts.activate")(function* (
          activation: SavingsActivation,
        ) {
          const { account, stellarExit } = activation;

          if (
            Option.isNone(implementation) ||
            !(yield* authorizedByAccount(activation, implementation.value))
          )
            return new SavingsActivationRefused();

          const before = yield* standing(stellarExit, account);

          if (!(before instanceof SavingsNotActivated)) return before;

          const accountNonce = yield* ledger
            .accountNonce(account)
            .pipe(Effect.catchTag("CallReverted", ledgerFault));

          if (activation.authorization.nonce !== accountNonce)
            return new SavingsActivationRefused();

          const implemented = yield* ledger
            .deployed(implementation.value)
            .pipe(Effect.catchTag("CallReverted", ledgerFault));

          if (!implemented) return new SavingsActivationRefused();

          const relayer = privateKeyToAccount(Redacted.value(relayerSecret));

          const submitted = yield* ledger.submit(relayer, activation).pipe(
            Effect.map(Option.some),
            Effect.catchTag("CallReverted", () =>
              Effect.succeed(Option.none()),
            ),
          );

          if (Option.isNone(submitted)) return new SavingsActivationRefused();

          yield* Effect.logInfo("Savings activation submitted", {
            transaction: submitted.value.transaction,
          });

          const receipt = yield* ledger
            .settled(submitted.value)
            .pipe(Effect.catchTag("CallReverted", ledgerFault));

          const after = yield* standing(stellarExit, account);

          if (!(after instanceof SavingsNotActivated)) return after;

          return receipt === null
            ? new SavingsActivationPending({ account })
            : new SavingsActivationRefused();
        });

        const activation = Effect.fn("YieldAccounts.activation")(function* (
          wallet: AccountAddress,
          account: EvmAddress,
        ) {
          const current = yield* standing(wallet, account);

          return current instanceof SavingsActivated
            ? current
            : new SavingsNotActivated();
        });

        return YieldAccounts.of({ authorizationNonce, activate, activation });
      }),
    );

  static readonly layer = YieldAccounts.layerFor(networkProfile);
}
