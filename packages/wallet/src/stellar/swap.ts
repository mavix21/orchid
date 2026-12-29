import {
  Account,
  Operation,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import {
  sameAsset,
  formatAmount,
  precisionOf,
  UnsignedEnvelope,
} from "../contract";
import {
  swapLifetime,
  SwapTerms,
  swapMinimum,
  swapMaximum,
  isSwappable,
} from "../contract/swap";
import { toStellarAsset } from "./assets";
import { baseFee, network, networkPassphrase } from "./network";

const operation = (terms: SwapTerms) => {
  const source = precisionOf(terms.source);
  const destination = precisionOf(terms.destination);

  const payment = {
    sendAsset: toStellarAsset(terms.source),
    destination: terms.wallet,
    destAsset: toStellarAsset(terms.destination),
    path: terms.path.map(toStellarAsset),
  };

  return terms.sendMax === undefined
    ? Operation.pathPaymentStrictSend({
        ...payment,
        sendAmount: formatAmount(terms.input, source),
        destMin: formatAmount(terms.minimum, destination),
      })
    : Operation.pathPaymentStrictReceive({
        ...payment,
        sendMax: formatAmount(terms.sendMax, source),
        destAmount: formatAmount(terms.netOutput, destination),
      });
};

export const draftSwap = (terms: SwapTerms, currentSequence: string) =>
  UnsignedEnvelope.make(
    new TransactionBuilder(new Account(terms.wallet, currentSequence), {
      fee: baseFee,
      networkPassphrase,
    })
      .addOperation(operation(terms))
      .setTimebounds(terms.maxTime - swapLifetime, terms.maxTime)
      .build()
      .toXDR(),
  );

const supported = (terms: SwapTerms) =>
  Schema.is(SwapTerms)(terms) &&
  terms.network === network &&
  isSwappable(terms.source) &&
  isSwappable(terms.destination) &&
  !sameAsset(terms.source, terms.destination) &&
  terms.netOutput <= precisionOf(terms.destination).maximum &&
  (terms.sendMax ?? terms.input) <= precisionOf(terms.source).maximum &&
  (terms.sendMax === undefined
    ? terms.minimum === swapMinimum(terms.netOutput)
    : terms.minimum === terms.netOutput &&
      terms.sendMax >= terms.input &&
      terms.sendMax <= swapMaximum(terms.input)) &&
  terms.commission === 0n &&
  terms.networkFeePaidByHolder === 0n;

export const matchesSwap = (
  terms: SwapTerms,
  currentSequence: string,
  envelope: UnsignedEnvelope,
) =>
  Option.contains(
    Option.liftThrowable(() => {
      const tx = TransactionBuilder.fromXDR(envelope, networkPassphrase);

      return (
        supported(terms) &&
        tx instanceof Transaction &&
        tx.source === terms.wallet &&
        BigInt(tx.sequence) > 0n &&
        tx.sequence === String(BigInt(currentSequence) + 1n) &&
        draftSwap(terms, currentSequence) === envelope
      );
    })(),
    true,
  );
