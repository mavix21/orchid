import {
  FeeBumpTransaction,
  Keypair,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import {
  Approval,
  SigningRequest,
  type UnsignedEnvelope,
} from "../src/contract";
import { Chain } from "../src/server/Chain.server";
import { signingPayload } from "../src/stellar/envelopes";
import { networkPassphrase } from "../src/stellar/network";
import {
  chainWithHttp,
  httpClientAnswering,
  jsonResponse,
  operatingEntries,
  rpcOk,
} from "./rpc-answering";
import { rotatedSigners } from "./stellar-settings";
import { addressOf } from "./test-keys";

export const holder = Keypair.random();
export const address = addressOf(holder);

export const chainReading = (
  entries: ReadonlyArray<{ readonly xdr: string }>,
  signers = rotatedSigners,
) =>
  chainWithHttp(
    httpClientAnswering(() =>
      Effect.succeed(jsonResponse(rpcOk({ entries, latestLedger: 100 }))),
    ),
    signers,
  );

export const chainLayer = chainReading(operatingEntries);

export const decodeTx = (raw: string) => {
  const tx = TransactionBuilder.fromXDR(raw, networkPassphrase);

  if (!(tx instanceof Transaction)) throw new Error("Expected transaction");

  return tx;
};

export const decodeFeeBump = (raw: string) => {
  const tx = TransactionBuilder.fromXDR(raw, networkPassphrase);

  if (!(tx instanceof FeeBumpTransaction)) throw new Error("Expected fee bump");

  return tx;
};

export const seal = (
  envelope: UnsignedEnvelope,
  expires: number,
  chain = chainLayer,
) =>
  Chain.use((c) =>
    c.seal(
      new SigningRequest({
        envelope,
        expiresAt: DateTime.makeUnsafe(expires * 1000),
      }),
      new Approval({ signature: holder.sign(signingPayload(envelope)) }),
      address,
    ),
  ).pipe(Effect.provide(chain));
