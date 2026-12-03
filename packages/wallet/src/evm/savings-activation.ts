import { type Hex, hashTypedData } from "viem";
import { hashAuthorization } from "viem/utils";
import type { AccountAddress, EvmAddress } from "../contract";

export interface ActivationTerms {
  readonly chainId: number;
  readonly account: EvmAddress;
  readonly implementation: EvmAddress;
  readonly stellarExit: AccountAddress;
  readonly deadline: number;
}

export interface DelegationTerms {
  readonly chainId: number;
  readonly implementation: EvmAddress;
  readonly nonce: number;
}

const activationTypes = {
  Activation: [
    { name: "implementation", type: "address" },
    { name: "stellarExit", type: "string" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

const firstAccountNonce = 0n;

export const activationDigest = (terms: ActivationTerms): Hex =>
  hashTypedData({
    domain: {
      name: "OrchidYieldAccount",
      version: "1",
      chainId: terms.chainId,
      verifyingContract: terms.account,
    },
    types: activationTypes,
    primaryType: "Activation",
    message: {
      implementation: terms.implementation,
      stellarExit: terms.stellarExit,
      nonce: firstAccountNonce,
      deadline: BigInt(terms.deadline),
    },
  });

export const delegationDigest = (terms: DelegationTerms): Hex =>
  hashAuthorization({
    chainId: terms.chainId,
    address: terms.implementation,
    nonce: terms.nonce,
  });

export const activationWindowSeconds = 600;
