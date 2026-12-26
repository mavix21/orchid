import { xdr } from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import type { AccountAddress } from "../contract";
import type { ChainUnreachable } from "../server/chain-errors.server";
import { accountKey, owns, parse } from "./ledger-assets.server";
import type { StellarRpc } from "./ledger.server";
import type { OperatingAccount } from "./signing-keys.server";

const thresholdPositions = { low: 1, medium: 2, high: 3 };

export interface RequiredAuthority extends OperatingAccount {
  readonly threshold: keyof typeof thresholdPositions;
}

export type UnauthorizedAccounts = (
  required: ReadonlyArray<RequiredAuthority>,
) => Effect.Effect<ReadonlyArray<AccountAddress>, ChainUnreachable>;

const weightOf = (
  account: xdr.AccountEntry,
  { address, signer }: OperatingAccount,
): number => {
  if (signer.publicKey() === address) return account.thresholds.value[0] ?? 0;

  const key = xdr.SignerKey.signerKeyTypeEd25519(signer.rawPublicKey());

  return account.signers.find((entry) => entry.key.equals(key))?.weight ?? 0;
};

const holdsAuthority = (
  account: xdr.AccountEntry,
  required: RequiredAuthority,
): boolean => {
  const weight = weightOf(account, required);

  const needed =
    account.thresholds.value[thresholdPositions[required.threshold]];

  return weight > 0 && needed !== undefined && weight >= needed;
};

export const unauthorizedAccounts =
  (rpc: StellarRpc): UnauthorizedAccounts =>
  (required) =>
    rpc.entries(required.map(({ address }) => accountKey(address))).pipe(
      Effect.map(({ entries = [] }) => {
        const accounts = parse(entries).flatMap(({ data }) =>
          data.type === "account" ? [data.value] : [],
        );

        return required
          .filter(
            (authority) =>
              !accounts.some(
                (account) =>
                  owns(authority.address, account.accountId) &&
                  holdsAuthority(account, authority),
              ),
          )
          .map(({ address }) => address);
      }),
    );
