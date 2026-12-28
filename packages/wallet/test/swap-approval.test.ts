import { expect, it } from "@effect/vitest";
import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import {
  Amount,
  PositiveAmount,
  UnsignedEnvelope,
  baseAsset,
  nativeAsset,
} from "../src/contract";
import { approveSwap, type SwapReview } from "../src/device/swap";
import { issuedAsset } from "../src/stellar/assets";
import { usdc } from "../src/stellar/network";
import { approvingDevice, installSealedWallet } from "./sealed-wallet-fixtures";
import { sendActors } from "./stellar-device-fixtures";
import { assertTagged } from "./tagged";

const { wallet, sender, pedro } = sendActors();

const payment = {
  sendAsset: usdc,
  sendAmount: "1",
  destination: sender,
  destAsset: Asset.native(),
  destMin: "4.975",
  path: [new Asset("EUR", pedro)],
};

const transaction = (
  changes: Partial<Parameters<typeof Operation.pathPaymentStrictSend>[0]> = {},
) =>
  new TransactionBuilder(new Account(sender, "41"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.pathPaymentStrictSend({ ...payment, ...changes }))
    .setTimebounds(0, 45);

const review = (
  builder = transaction(),
  network: SwapReview["terms"]["network"] = "testnet",
): SwapReview => ({
  terms: {
    wallet: sender,
    network,
    route: "first",
    path: [issuedAsset("EUR", pedro)],
    source: baseAsset,
    destination: nativeAsset,
    input: PositiveAmount.make(10_000_000n),
    netOutput: PositiveAmount.make(50_000_000n),
    minimum: PositiveAmount.make(49_750_000n),
    commission: Amount.make(0n),
    networkFeePaidByHolder: Amount.make(0n),
    maxTime: 45,
  },
  currentSequence: "41",
  envelope: UnsignedEnvelope.make(builder.build().toXDR()),
});

it.effect.each([
  {
    name: "different issuer",
    shown: review(transaction({ sendAsset: new Asset("USDC", pedro) })),
  },
  {
    name: "redirected output",
    shown: review(transaction({ destination: pedro })),
  },
  {
    name: "weaker minimum",
    shown: review(transaction({ destMin: "4.9749999" })),
  },
  { name: "changed route", shown: review(transaction({ path: [] })) },
  { name: "source override", shown: review(transaction({ source: sender })) },
  {
    name: "extra payment",
    shown: review(
      transaction().addOperation(
        Operation.payment({
          destination: pedro,
          asset: Asset.native(),
          amount: "1",
        }),
      ),
    ),
  },
  { name: "wrong sequence", shown: { ...review(), currentSequence: "42" } },
  { name: "wrong network", shown: review(transaction(), "mainnet") },
  { name: "insufficient time left", shown: review(), elapsed: 26000 },
])("rejects $name before passkey consent", ({ shown, elapsed = 0 }) =>
  Effect.gen(function* () {
    const { auth } = yield* installSealedWallet(wallet);
    auth.cancels = true;
    yield* TestClock.adjust(elapsed);

    assertTagged(
      yield* approveSwap(approvingDevice(auth), shown, () => shown),
      "DraftRejected",
    );
  }),
);

it.effect("signs the exact reviewed swap on the wallet network", () =>
  Effect.gen(function* () {
    const { auth } = yield* installSealedWallet(wallet);
    const shown = review();

    yield* TestClock.setTime(-1000);

    const result = yield* approveSwap(
      approvingDevice(auth),
      shown,
      () => shown,
    );

    assertTagged(result, "Signature");
    expect(
      Keypair.fromPublicKey(sender).verify(
        transaction().build().hash(),
        Buffer.from(result.approval.signature),
      ),
    ).toBe(true);
  }),
);

it.effect.each([
  {
    name: "cancellation",
    cancelled: true,
    delay: 0,
    outcome: "PasskeyCancelled",
  },
  { name: "replacement", cancelled: false, delay: 0, outcome: "DraftRejected" },
  { name: "expiry", cancelled: false, delay: 46, outcome: "DraftRejected" },
])(
  "withholds approval on $name during confirmation",
  ({ cancelled, delay, outcome }) =>
    Effect.gen(function* () {
      const { auth } = yield* installSealedWallet(wallet);
      const shown = review();
      let current = shown;
      auth.cancels = cancelled;

      const result = yield* approveSwap(
        {
          ...approvingDevice(auth),
          ceremony: {
            assert: (input) =>
              auth.assertions.assert(input).pipe(
                Effect.tap(() =>
                  delay > 0
                    ? TestClock.adjust(delay * 1000)
                    : Effect.sync(() => {
                        current = {
                          ...shown,
                          terms: { ...shown.terms, route: "replacement" },
                        };
                      }),
                ),
              ),
          },
        },
        shown,
        () => current,
      );

      expect(result._tag).toBe(outcome);
    }),
);
