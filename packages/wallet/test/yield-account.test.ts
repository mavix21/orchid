import "fake-indexeddb/auto";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { hexToBigInt, numberToHex, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  type AccountAddress,
  AuthorizationNonce,
  DelegationAuthorization,
  EvmAddress,
  SavingsActivated,
  SavingsActivation,
  SavingsActivationRefused,
  SavingsNotActivated,
  type SavingsPort,
} from "../src/contract";
import {
  type NetworkProfile,
  networkProfiles,
} from "../src/contract/network-profile";
import { DraftRejected } from "../src/device/outcomes";
import { makeSavingsEffects } from "../src/device/savings";
import {
  type ActivationRequest,
  savingsAccountOf,
  signSavingsActivation,
} from "../src/device/savings-key";
import { browserKeyStore } from "../src/device/browser-key-store";
import {
  type SecretPhrase,
  generateSecretPhrase,
} from "../src/device/secret-phrase";
import { activationWindowSeconds } from "../src/evm/savings-activation";
import { WalletSettings } from "../src/server/settings.server";
import {
  YieldAccountSettings,
  YieldAccounts,
  relayerSecretFrom,
} from "../src/server/YieldAccounts.server";
import { BaseLedger, baseLedgerLayer, relayerSecret } from "./base-ledger";
import { knownPhrase, signingKey } from "./device-fixtures";
import {
  approvingDevice,
  clearDatabase,
  enrollDisposableWallet,
  sealedKeyStore,
} from "./sealed-wallet-fixtures";
import { addressOf } from "./test-keys";

const yieldAccountAbi = parseAbi([
  "function stellarExit() view returns (string)",
]);

const yieldAccountsFor = (profile: NetworkProfile) =>
  YieldAccounts.layerFor(profile).pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(WalletSettings, {
          rpcUrl: "https://ledger.unused.test",
          reserveSponsorSecret: Redacted.make("unused"),
          feePayerSecret: Redacted.make("unused"),
          passkeyOrigins: [],
          humanCheckSecret: Redacted.make("unused"),
          sessionSecret: Redacted.make("unused"),
        }),
        Layer.succeed(YieldAccountSettings, {
          relayerSecret: relayerSecretFrom(relayerSecret),
        }),
        FetchHttpClient.layer,
      ),
    ),
  );

const testLayer = Layer.unwrap(
  Effect.map(BaseLedger, ({ profile }) => yieldAccountsFor(profile)),
).pipe(Layer.provideMerge(baseLedgerLayer));

const undeployed = EvmAddress.make(
  "0x000000000000000000000000000000000000dEaD",
);

const savingsPort = Effect.map(YieldAccounts, (accounts): SavingsPort => ({
  authorizationNonce: accounts.authorizationNonce,
  activate: accounts.activate,
  activation: accounts.activation,
}));

const relayerTransactions = Effect.flatMap(BaseLedger, ({ client }) =>
  Effect.promise(() =>
    client.getTransactionCount({
      address: privateKeyToAccount(relayerSecret).address,
    }),
  ),
);

const holder = () => {
  const phrase = generateSecretPhrase();

  return { phrase, wallet: addressOf(signingKey(phrase)) };
};

const activationFor = (
  wallet: AccountAddress,
  overrides: Partial<ActivationRequest> = {},
) =>
  Effect.gen(function* () {
    const { profile } = yield* BaseLedger;
    const now = Math.floor((yield* Clock.currentTimeMillis) / 1000);

    return {
      chainId: profile.yieldRoute.base.chainId,
      implementation: Option.getOrThrow(
        profile.yieldRoute.base.delegationImplementation,
      ),
      stellarExit: wallet,
      deadline: now + activationWindowSeconds,
      authorizationNonce: 0,
      ...overrides,
    } satisfies ActivationRequest;
  });

const signedWith =
  (overrides: Partial<ActivationRequest>) =>
  (phrase: SecretPhrase, wallet: AccountAddress) =>
    Effect.map(activationFor(wallet, overrides), (request) =>
      signSavingsActivation(phrase, request),
    );

const forgedByAnotherKey = (phrase: SecretPhrase, wallet: AccountAddress) =>
  Effect.map(
    signedWith({})(holder().phrase, wallet),
    (forged) =>
      new SavingsActivation({ ...forged, account: savingsAccountOf(phrase) }),
  );

const withHighSDelegation = (phrase: SecretPhrase, wallet: AccountAddress) =>
  Effect.map(signedWith({})(phrase, wallet), (activation) => {
    const { authorization } = activation;

    return new SavingsActivation({
      ...activation,
      authorization: new DelegationAuthorization({
        ...authorization,
        yParity: authorization.yParity === 1 ? 0 : 1,
        s: numberToHex(
          secp256k1.Point.CURVE().n - hexToBigInt(authorization.s),
          { size: 32 },
        ),
      }),
    });
  });

layer(testLayer, { excludeTestServices: true, concurrent: false })((it) => {
  it("derives the holder's Base account at m/44'/60'/0'/0/0", () => {
    expect(savingsAccountOf(knownPhrase)).toBe(
      "0x6b30c7d7657A83141186Cd8c155CDB90C8750371",
    );
  });

  it.effect(
    "deploys the delegation implementation at the testnet profile's address",
    () =>
      Effect.gen(function* () {
        const { deployedAt, client } = yield* BaseLedger;

        expect(deployedAt).toBe(
          Option.getOrThrow(
            networkProfiles.testnet.yieldRoute.base.delegationImplementation,
          ),
        );
        expect(
          yield* Effect.promise(() => client.getCode({ address: deployedAt })),
        ).toMatch(/^0x[0-9a-f]+$/u);
      }),
  );

  it.effect(
    "activates savings with one passkey while the relayer pays every fee",
    () =>
      Effect.gen(function* () {
        const { profile, client } = yield* BaseLedger;
        yield* Effect.promise(clearDatabase);

        const enrolled = yield* enrollDisposableWallet();
        yield* browserKeyStore.installSealed(enrolled.record);

        const savings = makeSavingsEffects(
          yield* savingsPort,
          sealedKeyStore,
          approvingDevice(enrolled.auth),
          profile,
        );

        expect(yield* savings.activation()).toEqual(new SavingsNotActivated());

        const account = savingsAccountOf(enrolled.phrase);

        expect(yield* savings.activate()).toEqual(
          new SavingsActivated({ account }),
        );
        expect(yield* savings.activation()).toEqual(
          new SavingsActivated({ account }),
        );
        expect(
          yield* Effect.promise(() =>
            client.readContract({
              address: account,
              abi: yieldAccountAbi,
              functionName: "stellarExit",
            }),
          ),
        ).toBe(enrolled.address);
        expect(
          yield* Effect.promise(() => client.getBalance({ address: account })),
        ).toBe(0n);
      }),
  );

  it.effect(
    "rejects a server answer for another account without signing or storing it",
    () =>
      Effect.gen(function* () {
        const { profile } = yield* BaseLedger;
        yield* Effect.promise(clearDatabase);

        const enrolled = yield* enrollDisposableWallet();
        yield* browserKeyStore.installSealed(enrolled.record);

        const port = yield* savingsPort;
        const substitute = savingsAccountOf(holder().phrase);

        const savings = makeSavingsEffects(
          {
            ...port,
            authorizationNonce: () =>
              Effect.succeed(
                new AuthorizationNonce({ account: substitute, nonce: 0 }),
              ),
          },
          sealedKeyStore,
          approvingDevice(enrolled.auth),
          profile,
        );

        expect(yield* savings.activate()).toEqual(new DraftRejected());
        expect(
          Option.getOrThrow(yield* browserKeyStore.readPublic()).savingsAccount,
        ).toBeUndefined();
      }),
  );

  it.effect.each([
    {
      name: "delegates on another chain",
      signed: signedWith({ chainId: 8453 }),
    },
    {
      name: "delegates to another implementation",
      signed: signedWith({ implementation: undeployed }),
    },
    { name: "has expired", signed: signedWith({ deadline: 1 }) },
    {
      name: "delegates with a stale account nonce",
      signed: signedWith({ authorizationNonce: 7 }),
    },
    {
      name: "outlives the activation window",
      signed: signedWith({ deadline: 4_000_000_000 }),
    },
    { name: "was signed by another key", signed: forgedByAnotherKey },
    {
      name: "carries a malleable high-s delegation",
      signed: withHighSDelegation,
    },
  ])("refuses an activation that $name before paying for it", ({ signed }) =>
    Effect.gen(function* () {
      const accounts = yield* YieldAccounts;
      const { phrase, wallet } = holder();
      const sponsored = yield* relayerTransactions;
      const activation = yield* signed(phrase, wallet);

      expect(yield* accounts.activate(activation)).toEqual(
        new SavingsActivationRefused(),
      );
      expect(yield* accounts.activation(wallet, activation.account)).toEqual(
        new SavingsNotActivated(),
      );
      expect(yield* relayerTransactions).toBe(sponsored);
    }),
  );

  it.effect(
    "refuses to pay for a delegation to an implementation with no code",
    () =>
      Effect.gen(function* () {
        const { profile } = yield* BaseLedger;
        const { phrase, wallet } = holder();
        const sponsored = yield* relayerTransactions;

        const activation = yield* signedWith({ implementation: undeployed })(
          phrase,
          wallet,
        );

        const outcome = yield* Effect.flatMap(YieldAccounts, (accounts) =>
          accounts.activate(activation),
        ).pipe(
          Effect.provide(
            yieldAccountsFor({
              ...profile,
              yieldRoute: {
                ...profile.yieldRoute,
                base: {
                  ...profile.yieldRoute.base,
                  delegationImplementation: Option.some(undeployed),
                },
              },
            }),
          ),
        );

        expect(outcome).toEqual(new SavingsActivationRefused());
        expect(yield* relayerTransactions).toBe(sponsored);
      }),
  );

  it.effect(
    "answers a replayed activation from the ledger and only for the bound wallet",
    () =>
      Effect.gen(function* () {
        const accounts = yield* YieldAccounts;
        const { phrase, wallet } = holder();
        const other = holder();

        const activation = signSavingsActivation(
          phrase,
          yield* activationFor(wallet),
        );

        const activated = new SavingsActivated({ account: activation.account });

        expect(yield* accounts.activate(activation)).toEqual(activated);
        expect(yield* accounts.activate(activation)).toEqual(activated);
        expect(
          yield* accounts.activation(other.wallet, activation.account),
        ).toEqual(new SavingsNotActivated());
        expect(
          yield* accounts.authorizationNonce(other.wallet, activation.account),
        ).toEqual(new SavingsActivationRefused());
        expect(
          yield* accounts.activate(
            signSavingsActivation(
              phrase,
              yield* activationFor(other.wallet, { authorizationNonce: 1 }),
            ),
          ),
        ).toEqual(new SavingsActivationRefused());
      }),
  );
});
