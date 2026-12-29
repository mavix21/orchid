import { expect, it } from "@effect/vitest";
import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import * as Deferred from "effect/Deferred";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import {
  Amount,
  Offline,
  PositiveAmount,
  SigningRequest,
  SwapDraft,
  type SwapPort,
  SwapPending,
  SwapReceipt,
  SwapSettled,
  UnsignedEnvelope,
  baseAsset,
  nativeAsset,
} from "../src/contract";
import { approveSwap, type SwapReview } from "../src/device/swap";
import { makeSwapEffects } from "../src/device/swaps";
import { issuedAsset } from "../src/stellar/assets";
import { usdc } from "../src/stellar/network";
import {
  approvingDevice,
  installSealedWallet,
  sealedKeyStore,
} from "./sealed-wallet-fixtures";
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

const receiveReview = (sendMax: string, reviewed: bigint) => {
  const builder = new TransactionBuilder(new Account(sender, "41"), {
    fee: "100",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: usdc,
        destination: sender,
        destAsset: Asset.native(),
        sendMax,
        destAmount: "5",
        path: payment.path,
      }),
    )
    .setTimebounds(0, 45);

  const shown = review(builder);

  return {
    ...shown,
    terms: {
      ...shown.terms,
      minimum: shown.terms.netOutput,
      sendMax: PositiveAmount.make(reviewed),
    },
  };
};

it.effect.each([
  {
    name: "higher debit than reviewed",
    shown: receiveReview("1.005", 10_040_000n),
  },
  {
    name: "matching but excessive maximum",
    shown: receiveReview("1.0050001", 10_050_001n),
  },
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

it.effect.each([
  { name: "send", shown: review() },
  { name: "receive", shown: receiveReview("1.005", 10_050_000n) },
])("signs the reviewed strict $name on the wallet network", ({ shown }) =>
  Effect.gen(function* () {
    const { auth } = yield* installSealedWallet(wallet);
    yield* TestClock.setTime(-1000);

    const result = yield* approveSwap(
      approvingDevice(auth),
      shown,
      () => shown,
    );

    assertTagged(result, "Signature");
    expect(
      Keypair.fromPublicKey(sender).verify(
        TransactionBuilder.fromXDR(shown.envelope, Networks.TESTNET).hash(),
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

const draftFor = (route: string) => {
  const { terms, currentSequence, envelope } = review();

  return SwapDraft.make({
    terms: { ...terms, route },
    currentSequence,
    request: new SigningRequest({
      envelope,
      expiresAt: DateTime.makeUnsafe(terms.maxTime * 1000),
    }),
  });
};

const { source, destination, input } = review().terms;
const intent = { source, destination, input };

const swapping = (port: Partial<SwapPort>) =>
  Effect.gen(function* () {
    const { auth } = yield* installSealedWallet(wallet);

    return makeSwapEffects(
      {
        swapFunds: () => Effect.die("Not used by test"),
        draftSwap: () => Effect.succeed(draftFor("first")),
        swap: () => Effect.die("Not used by test"),
        swapReceipt: () => Effect.die("Not used by test"),
        ...port,
      },
      sealedKeyStore,
      approvingDevice(auth),
    );
  });

it.effect(
  "keeps a signed swap on the device until its lost answer is recovered",
  () =>
    Effect.gen(function* () {
      const submitted = yield* Ref.make(false);
      const unresolved = yield* Deferred.make<void>();
      const { terms } = draftFor("first");

      const settled = SwapReceipt.make({
        terms,
        state: SwapSettled.make({
          spent: input,
          received: PositiveAmount.make(49_900_000n),
          settledAt: DateTime.makeUnsafe(0),
        }),
      });

      const pending = SwapReceipt.make({
        terms,
        state: SwapPending.make({ expiresAt: DateTime.makeUnsafe(45_000) }),
      });

      const swaps = yield* swapping({
        swap: () =>
          Ref.getAndSet(submitted, true).pipe(
            Effect.flatMap((again) =>
              again
                ? Effect.die("Submitted twice")
                : Effect.fail(new Offline()),
            ),
          ),
        swapReceipt: (_, route) =>
          Effect.gen(function* () {
            if (route !== terms.route) return yield* Effect.die("Wrong swap");

            return (yield* Deferred.succeed(unresolved, undefined))
              ? pending
              : settled;
          }),
      });

      const draft = yield* swaps.review(intent);

      assertTagged(draft, "SwapDraft");

      const confirming = yield* Effect.forkChild(
        swaps.confirm(draft, () => Effect.void),
      );

      yield* Deferred.await(unresolved);
      expect(yield* swaps.outstanding()).toEqual(Option.some(terms));
      yield* TestClock.adjust("3 seconds");
      expect(yield* Fiber.join(confirming)).toEqual(settled);
      expect(yield* swaps.outstanding()).toEqual(Option.none());
    }),
);

it.effect(
  "follows the outstanding swap when another tab confirms a second",
  () =>
    Effect.gen(function* () {
      const { auth } = yield* installSealedWallet(wallet);
      const submitted = yield* Ref.make<ReadonlyArray<string>>([]);

      const tab = (route: string) =>
        makeSwapEffects(
          {
            swapFunds: () => Effect.die("Not used by test"),
            draftSwap: () => Effect.succeed(draftFor(route)),
            swap: ({ route: sent }) =>
              Ref.update(submitted, (routes) => [...routes, sent]).pipe(
                Effect.andThen(Effect.fail(new Offline())),
              ),
            swapReceipt: () => Effect.fail(new Offline()),
          },
          sealedKeyStore,
          approvingDevice(auth),
        );

      const tabs = ["first", "second"].map(tab);

      yield* Effect.forEach(
        tabs,
        (swaps) =>
          Effect.gen(function* () {
            const draft = yield* swaps.review(intent);

            assertTagged(draft, "SwapDraft");
            assertTagged(
              yield* swaps.confirm(draft, () => Effect.void),
              "Offline",
            );
          }),
        { concurrency: "unbounded" },
      );

      const routes = yield* Ref.get(submitted);

      expect(routes).toHaveLength(1);
      expect(
        Option.map(yield* tab("third").outstanding(), ({ route }) => route),
      ).toEqual(Option.fromUndefinedOr(routes[0]));
    }),
);

it.effect("never submits a review that a newer one replaced", () =>
  Effect.gen(function* () {
    const routes = ["first", "second"];

    const swaps = yield* swapping({
      draftSwap: () =>
        Effect.sync(() => draftFor(routes.shift() ?? "exhausted")),
    });

    const replaced = yield* swaps.review(intent);

    assertTagged(replaced, "SwapDraft");
    yield* swaps.review(intent);
    assertTagged(
      yield* swaps.confirm(replaced, () =>
        Effect.die("Signed a replaced review"),
      ),
      "DraftRejected",
    );
  }),
);

it.effect("rejects a draft that answers another intent", () =>
  Effect.gen(function* () {
    const swaps = yield* swapping({});
    assertTagged(
      yield* swaps.review({
        source,
        destination,
        receive: review().terms.netOutput,
      }),
      "DraftRejected",
    );

    assertTagged(
      yield* swaps.review({
        ...intent,
        input: PositiveAmount.make(20_000_000n),
      }),
      "DraftRejected",
    );
  }),
);
