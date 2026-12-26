import {
  type Keypair,
  type Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { StroopsPerOperation } from "./fee-bids.server";
import { networkPassphrase } from "./network";

export const sealFeeBump = (
  inner: Transaction,
  feePayer: Keypair,
  bid: StroopsPerOperation,
) => {
  const outer = TransactionBuilder.buildFeeBumpTransaction(
    feePayer.publicKey(),
    bid.toString(),
    inner,
    networkPassphrase,
  );

  outer.sign(feePayer);

  return { envelope: outer.toXDR(), hash: bytesToHex(outer.hash()) };
};
