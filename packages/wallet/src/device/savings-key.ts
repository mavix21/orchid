import { secp256k1 } from "@noble/curves/secp256k1.js";
import { HDKey } from "@scure/bip32";
import { mnemonicToSeedSync } from "@scure/bip39";
import * as Schema from "effect/Schema";
import { bytesToHex, hexToBytes } from "viem";
import { publicKeyToAddress } from "viem/accounts";
import {
  type AccountAddress,
  DelegationAuthorization,
  EvmAddress,
  SavingsActivation,
} from "../contract";
import { activationDigest, delegationDigest } from "../evm/savings-activation";
import type { SecretPhrase } from "./secret-phrase";

export const savingsDerivationPath = "m/44'/60'/0'/0/0";

export interface ActivationRequest {
  readonly chainId: number;
  readonly implementation: EvmAddress;
  readonly stellarExit: AccountAddress;
  readonly deadline: number;
  readonly authorizationNonce: number;
}

interface SavingsKey {
  readonly account: EvmAddress;
  readonly sign: (digest: `0x${string}`) => {
    readonly yParity: 0 | 1;
    readonly r: `0x${string}`;
    readonly s: `0x${string}`;
  };
}

const wiped = <A>(key: HDKey, use: (key: HDKey) => A): A => {
  try {
    return use(key);
  } finally {
    key.wipePrivateData();
  }
};

const withSavingsKey = <A>(
  phrase: SecretPhrase,
  use: (key: SavingsKey) => A,
): A => {
  const seed = mnemonicToSeedSync(phrase);

  try {
    return wiped(HDKey.fromMasterSeed(seed), (master) =>
      wiped(
        master.derive(savingsDerivationPath),
        ({ privateKey, publicKey }) => {
          if (privateKey === null || publicKey === null)
            throw new Error("Derived savings key is incomplete");

          return use({
            account: Schema.decodeSync(EvmAddress)(
              publicKeyToAddress(
                bytesToHex(secp256k1.Point.fromBytes(publicKey).toBytes(false)),
              ),
            ),
            sign: (digest) => {
              const signature = secp256k1.sign(hexToBytes(digest), privateKey, {
                prehash: false,
                format: "recovered",
              });

              return {
                yParity: signature[0] === 1 ? 1 : 0,
                r: bytesToHex(signature.subarray(1, 33)),
                s: bytesToHex(signature.subarray(33, 65)),
              };
            },
          });
        },
      ),
    );
  } finally {
    seed.fill(0);
  }
};

export const savingsAccountOf = (phrase: SecretPhrase): EvmAddress =>
  withSavingsKey(phrase, (key) => key.account);

export const signSavingsActivation = (
  phrase: SecretPhrase,
  request: ActivationRequest,
): SavingsActivation =>
  withSavingsKey(phrase, (key) => {
    const delegation = key.sign(
      delegationDigest({
        chainId: request.chainId,
        implementation: request.implementation,
        nonce: request.authorizationNonce,
      }),
    );

    const activation = key.sign(
      activationDigest({
        chainId: request.chainId,
        account: key.account,
        implementation: request.implementation,
        stellarExit: request.stellarExit,
        deadline: request.deadline,
      }),
    );

    return new SavingsActivation({
      account: key.account,
      authorization: new DelegationAuthorization({
        chainId: request.chainId,
        address: request.implementation,
        nonce: request.authorizationNonce,
        ...delegation,
      }),
      stellarExit: request.stellarExit,
      deadline: request.deadline,
      signature: `${activation.r}${activation.s.slice(2)}${activation.yParity === 1 ? "1c" : "1b"}`,
    });
  });
