import {
  Asset,
  FeeBumpTransaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { bytesToHex } from "@noble/hashes/utils.js";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { AccountAddress, PositiveAmount } from "../contract";
import { networkPassphrase } from "../stellar/network";
import type { ChainUnreachable } from "./chain-errors.server";
import type { AccountState } from "../stellar/ledger.server";

export class Sealed extends Schema.Class<Sealed>("Sealed")({
  envelope: Schema.String,
  hash: Schema.String,
  expiresAt: Schema.DateTimeUtcFromString,
}) {}

export class Applied extends Schema.TaggedClass<Applied>()("Applied", {
  at: Schema.DateTimeUtcFromString,
  received: Schema.optional(PositiveAmount),
  spent: Schema.optional(PositiveAmount),
}) {}

export class Rejected extends Schema.TaggedClass<Rejected>()("Rejected", {
  code: Schema.String,
}) {}

export class Expired extends Schema.TaggedClass<Expired>()("Expired", {}) {}

export class Undecided extends Schema.TaggedClass<Undecided>()(
  "Undecided",
  {},
) {}

export type Settlement = Applied | Rejected | Expired | Undecided;

export const resultCode = (
  transactionResult: xdr.TransactionResult,
): string => {
  const result = transactionResult.result;

  return result.type === "txFeeBumpInnerFailed"
    ? result.innerResultPair.result.result.type
    : result.type;
};

const lookupWindow = {
  latestLedger: Schema.Number,
  latestLedgerCloseTime: Schema.NumberFromString,
  oldestLedgerCloseTime: Schema.NumberFromString,
};

export const RawTransactionLookup = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("SUCCESS"),
    createdAt: Schema.NumberFromString,
    resultXdr: Schema.optional(Schema.String),
    ...lookupWindow,
  }),
  Schema.Struct({
    status: Schema.Literal("FAILED"),
    resultXdr: Schema.String,
    ...lookupWindow,
  }),
  Schema.Struct({ status: Schema.Literal("NOT_FOUND"), ...lookupWindow }),
]);

export type TransactionLookup = typeof RawTransactionLookup.Type;

const innerTransactionOf = (encoded: string) => {
  const envelope = TransactionBuilder.fromXDR(encoded, networkPassphrase);

  return envelope instanceof FeeBumpTransaction
    ? envelope.innerTransaction
    : envelope;
};

export const innerHashOf = (envelope: string) =>
  bytesToHex(innerTransactionOf(envelope).hash());

const pathResult = (result: xdr.TransactionResult) => {
  const outer = result.result;

  const inner =
    outer.type === "txFeeBumpInnerSuccess" ||
    outer.type === "txFeeBumpInnerFailed"
      ? outer.innerResultPair.result.result
      : outer;

  if (
    (inner.type !== "txSuccess" && inner.type !== "txFailed") ||
    inner.results.length !== 1
  )
    return;
  const [operation] = inner.results;

  if (operation?.type !== "opInner") return;

  if (operation.tr.type === "pathPaymentStrictSend")
    return operation.tr.pathPaymentStrictSendResult;

  if (operation.tr.type === "pathPaymentStrictReceive")
    return operation.tr.pathPaymentStrictReceiveResult;
};

const paymentAmounts = Option.liftThrowable(
  (encoded: string, sealed: Sealed) => {
    const result = pathResult(xdr.TransactionResult.fromXDR(encoded, "base64"));

    if (result?.type === "pathPaymentStrictSendSuccess")
      return { received: PositiveAmount.make(result.success.last.amount) };

    if (result?.type !== "pathPaymentStrictReceiveSuccess") return;
    const [operation] = innerTransactionOf(sealed.envelope).operations;

    if (operation?.type !== "pathPaymentStrictReceive") return;
    const source = operation.sendAsset;

    const spent = result.success.offers.reduce((total, { value }) => {
      const bought = source.equals(Asset.fromOperation(value.assetBought))
        ? value.amountBought
        : 0n;

      const sold = source.equals(Asset.fromOperation(value.assetSold))
        ? value.amountSold
        : 0n;

      return total + bought - sold;
    }, 0n);

    return {
      received: PositiveAmount.make(result.success.last.amount),
      spent: PositiveAmount.make(spent),
    };
  },
);

function settlementFromResponse(
  response: TransactionLookup,
  sealed: Sealed,
  sender: Option.Option<AccountState>,
): Settlement {
  if (response.status === "SUCCESS") {
    const at = DateTime.makeUnsafe(response.createdAt * 1000);

    if (!response.resultXdr) return new Applied({ at });

    const payment = paymentAmounts(response.resultXdr, sealed);

    return new Applied({ at, ...Option.getOrUndefined(payment) });
  }

  if (response.status === "FAILED") {
    const result = xdr.TransactionResult.fromXDR(response.resultXdr, "base64");

    const failure = pathResult(result)?.type;

    if (failure === "pathPaymentStrictReceiveOverSendmax")
      return new Rejected({ code: "aboveMaximum" });

    if (failure === "pathPaymentStrictSendUnderDestmin")
      return new Rejected({ code: "belowMinimum" });
    const code = resultCode(result);

    if (code === "txFailed") return new Rejected({ code });
  }

  const inner = innerTransactionOf(sealed.envelope);

  const minTime = Number(inner.timeBounds?.minTime);

  if (
    Option.isSome(sender) &&
    sender.value.ledger >= response.latestLedger &&
    BigInt(sender.value.sequence) < BigInt(inner.sequence) &&
    response.oldestLedgerCloseTime <= minTime &&
    response.latestLedgerCloseTime * 1000 >
      DateTime.toEpochMillis(sealed.expiresAt)
  )
    return new Expired();

  if (
    response.status === "NOT_FOUND" &&
    Option.isSome(sender) &&
    response.latestLedger >= sender.value.ledger &&
    BigInt(sender.value.sequence) >= BigInt(inner.sequence) &&
    response.oldestLedgerCloseTime <= minTime
  )
    return new Rejected({ code: "sequence_consumed" });

  return new Undecided();
}

export interface SettlementReader {
  transaction(hash: string): Effect.Effect<TransactionLookup, ChainUnreachable>;
  account(
    address: AccountAddress,
  ): Effect.Effect<Option.Option<AccountState>, ChainUnreachable>;
}

export const resolveSettlement = Effect.fn("Chain.resolveSettlement")(
  function* (sealed: Sealed, reader: SettlementReader) {
    const inner = innerTransactionOf(sealed.envelope);

    const innerHash = bytesToHex(inner.hash());

    const outerResponse = yield* reader.transaction(sealed.hash);
    const outer = settlementFromResponse(outerResponse, sealed, Option.none());

    if (
      Predicate.isTagged(outer, "Applied") ||
      Predicate.isTagged(outer, "Rejected")
    )
      return outer;

    const innerResponse =
      innerHash === sealed.hash
        ? outerResponse
        : yield* reader.transaction(innerHash);

    const found = settlementFromResponse(innerResponse, sealed, Option.none());

    if (
      Predicate.isTagged(found, "Applied") ||
      Predicate.isTagged(found, "Rejected")
    )
      return found;

    const sender = yield* reader.account(
      Schema.decodeSync(AccountAddress)(inner.source),
    );

    const confirmed = yield* reader.transaction(innerHash);

    return settlementFromResponse(confirmed, sealed, sender);
  },
);
