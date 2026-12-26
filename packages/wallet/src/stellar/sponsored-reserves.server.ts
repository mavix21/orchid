import {
  FeeBumpTransaction,
  type OperationRecord,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import * as Array from "effect/Array";
import * as Schema from "effect/Schema";
import { AccountAddress } from "../contract";
import { networkPassphrase } from "./network";

export const accountReserves = 2;

export const trustlineReserves = 1;

export const openingReserves = accountReserves + trustlineReserves;

export const unclaimedFundsReserves = 2;

const decodeAddress = Schema.decodeSync(AccountAddress);

const reserveChange = (operation: OperationRecord): number => {
  switch (operation.type) {
    case "createAccount":
      return accountReserves;
    case "changeTrust":
      return Number(operation.limit) === 0
        ? -trustlineReserves
        : trustlineReserves;
    case "createClaimableBalance":
      return operation.claimants.length;
    case "setOptions":
      return operation.signer ? 1 : 0;
    default:
      return 0;
  }
};

export const commitmentOf = (envelope: string) => {
  const signed = TransactionBuilder.fromXDR(envelope, networkPassphrase);

  const inner =
    signed instanceof FeeBumpTransaction ? signed.innerTransaction : signed;

  return {
    source: decodeAddress(inner.source),
    sequence: BigInt(inner.sequence),
    expiresAt: Number(inner.timeBounds?.maxTime),
    fee: BigInt(signed.fee),
    reserves: Math.max(
      ...Array.scan(
        inner.operations,
        0,
        (held, operation) => held + reserveChange(operation),
      ),
    ),
  };
};
