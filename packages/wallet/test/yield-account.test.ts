import "fake-indexeddb/auto";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  type AccountAddress,
  AuthorizationNonce,
  EvmAddress,
  SavingsActivated,
  SavingsActivation,
  SavingsActivationRefused,
  SavingsNotActivated,
  type SavingsPort,
} from "../src/contract";
import { networkProfiles } from "../src/contract/network-profile";
import { DraftRejected } from "../src/device/outcomes";
import { makeSavingsEffects } from "../src/device/savings";
import {
  type ActivationRequest,
  savingsAccountOf,
  signSavingsActivation,
} from "../src/device/savings-key";
import { browserKeyStore } from "../src/device/browser-key-store";
import { generateSecretPhrase } from "../src/device/secret-phrase";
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

const testLayer = Layer.unwrap(
  Effect.gen(function* () {
    const { profile } = yield* BaseLedger;

    return YieldAccounts.layerFor(profile).pipe(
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
  }),
).pipe(Layer.provideMerge(baseLedgerLayer));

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
      altered: { chainId: 8453 },
    },
    {
      name: "delegates to another implementation",
      altered: {
        implementation: EvmAddress.make(
          "0x000000000000000000000000000000000000dEaD",
        ),
      },
    },
    { name: "has expired", altered: { deadline: 1 } },
    {
      name: "delegates with a stale account nonce",
      altered: { authorizationNonce: 7 },
    },
    {
      name: "outlives the activation window",
      altered: { deadline: 4_000_000_000 },
    },
  ])("refuses an activation that $name before paying for it", ({ altered }) =>
    Effect.gen(function* () {
      const accounts = yield* YieldAccounts;
      const { phrase, wallet } = holder();
      const sponsored = yield* relayerTransactions;

      const activation = signSavingsActivation(
        phrase,
        yield* activationFor(wallet, altered),
      );

      expect(yield* accounts.activate(activation)).toEqual(
        new SavingsActivationRefused(),
      );
      expect(yield* accounts.activation(wallet, activation.account)).toEqual(
        new SavingsNotActivated(),
      );
      expect(yield* relayerTransactions).toBe(sponsored);
    }),
  );

  it.effect("refuses an activation signed by another key", () =>
    Effect.gen(function* () {
      const accounts = yield* YieldAccounts;
      const { phrase, wallet } = holder();
      const impostor = holder();
      const account = savingsAccountOf(phrase);

      const forged = new SavingsActivation({
        ...signSavingsActivation(impostor.phrase, yield* activationFor(wallet)),
        account,
      });

      expect(yield* accounts.activate(forged)).toEqual(
        new SavingsActivationRefused(),
      );
      expect(yield* accounts.activation(wallet, account)).toEqual(
        new SavingsNotActivated(),
      );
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
