import { expect, it } from "@effect/vitest";
import {
  Account,
  FeeBumpTransaction,
  Keypair,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import {
  Approval,
  PositiveAmount,
  SigningRequest,
  baseAsset,
} from "../src/contract";
import { Chain } from "../src/server/Chain.server";
import { draftPayment, signingPayload } from "../src/stellar/envelopes";
import { networkPassphrase } from "../src/stellar/network";
import {
  accountEntryXdr,
  cappedChain,
  feeStatsReply,
  rpcError,
  rpcOk,
} from "./rpc-answering";
import { addressOf, randomAddress } from "./test-keys";

const holder = Keypair.random();
const address = addressOf(holder);

const feesOf = (envelope: string) => {
  const outer = TransactionBuilder.fromXDR(envelope, networkPassphrase);

  if (!(outer instanceof FeeBumpTransaction))
    throw new Error("Expected fee bump");

  return { outer: outer.fee, inner: outer.innerTransaction.fee };
};

const sealedPaymentFees = Effect.gen(function* () {
  const minTime = Math.floor((yield* Clock.currentTimeMillis) / 1000);
  const maxTime = minTime + 120;

  const envelope = draftPayment({
    asset: baseAsset,
    source: new Account(address, "123"),
    to: randomAddress(),
    amount: Schema.decodeSync(PositiveAmount)("1"),
    minTime,
    maxTime,
  });

  const sealed = yield* Chain.use((chain) =>
    chain.seal(
      new SigningRequest({
        envelope,
        expiresAt: DateTime.makeUnsafe(maxTime * 1000),
      }),
      new Approval({ signature: holder.sign(signingPayload(envelope)) }),
      address,
    ),
  );

  return feesOf(sealed.envelope);
});

it.effect.each([
  [
    "the ceiling when fees surge past it",
    feeStatsReply("900000"),
    "2000",
    "4000",
  ],
  ["the fallback when statistics are unavailable", rpcError, "5000", "2000"],
  [
    "the fallback when statistics are unusable",
    feeStatsReply("0"),
    "5000",
    "2000",
  ],
  ["the ceiling when the fallback exceeds it", rpcError, "300", "600"],
] as const)(
  "a sealed payment bids %s and keeps its inner fee",
  ([name, statistics, ceiling, outer]) =>
    Effect.gen(function* () {
      const chain = cappedChain(
        `https://${encodeURIComponent(name.replaceAll(" ", "-"))}.test`,
        ceiling,
        () => statistics,
      );

      expect(yield* sealedPaymentFees.pipe(Effect.provide(chain))).toEqual({
        outer,
        inner: "100",
      });
    }),
);

it.effect("fee statistics are reused briefly and never once stale", () =>
  Effect.gen(function* () {
    let statistics = feeStatsReply("300");

    const chain = cappedChain(
      "https://changing.test",
      "5000",
      () => statistics,
    );

    const outerFee = sealedPaymentFees.pipe(
      Effect.provide(chain),
      Effect.map((fees) => fees.outer),
    );

    expect(yield* outerFee).toBe("600");
    statistics = feeStatsReply("700", 112);
    expect(yield* outerFee).toBe("600");

    yield* TestClock.adjust("1 minute");
    expect(yield* outerFee).toBe("1400");
    yield* TestClock.adjust("1 minute");
    expect(yield* outerFee).toBe("2000");

    statistics = feeStatsReply("800", 124);
    expect(yield* outerFee).toBe("1600");

    statistics = rpcError;
    yield* TestClock.adjust("1 minute");
    expect(yield* outerFee).toBe("2000");
  }),
);

it.effect("a link cleanup bids within the same ceiling", () =>
  Effect.gen(function* () {
    const chain = cappedChain("https://cleanup.test", "2000", (method) =>
      method === "getFeeStats"
        ? feeStatsReply("900000")
        : rpcOk({
            entries: [{ xdr: accountEntryXdr(holder, 123n) }],
            latestLedger: 7,
          }),
    );

    const cleanup = yield* Chain.use((c) => c.sealLinkCleanup(address)).pipe(
      Effect.provide(chain),
    );

    expect(feesOf(Option.getOrThrow(cleanup).envelope)).toEqual({
      outer: "4000",
      inner: "100",
    });
  }),
);
