import {
  Account,
  Operation,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import * as Option from "effect/Option";
import { formatAmount, precisionOf, UnsignedEnvelope } from "../contract";
import { swapLifetime, type SwapTerms } from "../contract/swap";
import { toStellarAsset } from "./assets";
import { baseFee, networkPassphrase } from "./network";

export const draftSwap = (terms: SwapTerms, currentSequence: string) =>
  UnsignedEnvelope.make(
    new TransactionBuilder(new Account(terms.wallet, currentSequence), {
      fee: baseFee,
      networkPassphrase,
    })
      .addOperation(
        Operation.pathPaymentStrictSend({
          sendAsset: toStellarAsset(terms.source),
          sendAmount: formatAmount(terms.input, precisionOf(terms.source)),
          destination: terms.wallet,
          destAsset: toStellarAsset(terms.destination),
          destMin: formatAmount(terms.minimum, precisionOf(terms.destination)),
          path: terms.path.map(toStellarAsset),
        }),
      )
      .setTimebounds(terms.maxTime - swapLifetime, terms.maxTime)
      .build()
      .toXDR(),
  );

export const matchesSwap = (
  terms: SwapTerms,
  currentSequence: string,
  envelope: UnsignedEnvelope,
) =>
  Option.contains(
    Option.liftThrowable(() => {
      const tx = TransactionBuilder.fromXDR(envelope, networkPassphrase);

      return (
        tx instanceof Transaction &&
        tx.source === terms.wallet &&
        BigInt(tx.sequence) > 0n &&
        tx.sequence === String(BigInt(currentSequence) + 1n) &&
        draftSwap(terms, currentSequence) === envelope
      );
    })(),
    true,
  );
