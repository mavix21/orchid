import { type Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { StroopsPerOperation } from "./fee-bids.server";
import { networkPassphrase } from "./network";
import type { OperatingAccount } from "./signing-keys.server";

export const sealFeeBump = (
  inner: Transaction,
  feePayer: OperatingAccount,
  bid: StroopsPerOperation,
) => {
  const outer = TransactionBuilder.buildFeeBumpTransaction(
    feePayer.address,
    bid.toString(),
    inner,
    networkPassphrase,
  );

  outer.sign(feePayer.signer);

  return { envelope: outer.toXDR(), hash: bytesToHex(outer.hash()) };
};
