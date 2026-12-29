import { Database } from "@workspace/db";
import { eq } from "drizzle-orm";
import { swaps } from "../src/server/tables.server";
import { expect, layer } from "@effect/vitest";
import {
  Asset,
  Keypair,
  nativeToScVal,
  xdr,
  FeeBumpTransaction,
  Networks,
} from "@stellar/stellar-sdk";
import { bytesToHex } from "@noble/hashes/utils.js";
import * as DateTime from "effect/DateTime";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  baseAsset,
  DepositActivity,
  nativeAsset,
  PositiveAmount,
  OpenTrustline,
} from "../src/contract";
import { networkProfile } from "../src/contract/network-profile";
import { Deposits } from "../src/server/Deposits.server";
import { AssetEvent } from "../src/server/chain-deposits.server";
import { Wallet } from "../src/server/Wallet.server";
import { resolveSettlement } from "../src/server/Chain.server";
import { ReconcileSwap } from "../src/server/work-queue.server";
import { httpClientAnswering, jsonResponse, rpcOk } from "./rpc-answering";
import {
  activityOf,
  addressOf,
  approve,
  attend,
  assetOrder,
  draftTransfer,
  euro,
  euroLine,
  fundedWallet,
  fundHolder,
  holdingsFor,
  manage,
  selfOrder,
  send,
  sweep,
  useDisposableDatabase,
  stores,
  dbLayer,
  walletWith,
  accountState,
  walletWithChain,
  world,
} from "./stellar-harness";
import { assertTagged } from "./tagged";

useDisposableDatabase();

const receivePaths = (url: URL, estimate: string) => {
  const params = url.searchParams;

  if (
    url.pathname !== "/paths/strict-receive" ||
    params.get("source_assets") !== "native" ||
    params.get("destination_asset_issuer") !==
      networkProfile.stellar.usdcIssuer ||
    params.get("destination_amount") !== "10"
  )
    return [];

  const direct = {
    source_asset_type: "native",
    source_amount: estimate,
    destination_asset_type: "credit_alphanum4",
    destination_asset_code: "USDC",
    destination_asset_issuer: networkProfile.stellar.usdcIssuer,
    destination_amount: "10",
    path: [],
  };

  return [
    { ...direct, source_amount: "1", destination_amount: "9" },
    { ...direct, source_amount: "10.3" },
    direct,
  ];
};

const market = (available = true, estimate = "10.0000001") =>
  httpClientAnswering((request) =>
    Effect.sync(() => {
      if (request.method === "GET")
        return jsonResponse(
          JSON.stringify({
            _embedded: {
              records: request.url.includes("strict-receive")
                ? receivePaths(new URL(request.url), estimate)
                : [
                    {
                      source_asset_type: "credit_alphanum4",
                      source_asset_code: "USDC",
                      source_asset_issuer: networkProfile.stellar.usdcIssuer,
                      source_amount: "1",
                      destination_asset_type: "native",
                      destination_amount: "1",
                      path: [],
                    },
                  ],
            },
          }),
        );

      const price = nativeToScVal(
        {
          price: 100_000_000_000_000n,
          timestamp: BigInt(Math.floor(Date.now() / 1000)),
        },
        { type: { price: ["symbol", "i128"], timestamp: ["symbol", "u64"] } },
      );

      return jsonResponse(
        rpcOk({ results: available ? [{ xdr: price.toXDR("base64") }] : [] }),
      );
    }),
  );

const reviewing = (receive: boolean) =>
  Effect.gen(function* () {
    const key = yield* fundedWallet();
    const wallet = yield* Wallet;

    if (receive) fundHolder(key, { nativeBalance: 200_000_000n });

    const order = receive
      ? {
          source: nativeAsset,
          destination: baseAsset,
          receive: PositiveAmount.make(100_000_000n),
        }
      : {
          source: baseAsset,
          destination: nativeAsset,
          input: PositiveAmount.make(10_000_000n),
        };

    const quote = wallet.draftSwap({
      ...order,
      wallet: addressOf(key),
      network: "testnet",
    });

    const draft = yield* quote;

    assertTagged(draft, "SwapDraft");
    const approval = approve(draft.request, key);
    const submit = wallet.swap(draft.terms, approval);
    world.submitted.length = 0;

    return { key, wallet, order, terms: draft.terms, approval, submit, quote };
  });

const review = reviewing(false);

const operation = (payment: xdr.PathPaymentStrictSendResult) =>
  xdr.OperationResult.opInner(
    xdr.OperationResultTr.pathPaymentStrictSend(payment),
  );

const resultXdr = (result: xdr.TransactionResultResult) =>
  new xdr.TransactionResult({
    feeCharged: 200n,
    result,
    ext: xdr.TransactionResultExt.v0(),
  }).toXDR("base64");

layer(
  Layer.mergeAll(walletWith(undefined, undefined, market()), stores, dbLayer),
  { excludeTestServices: true, concurrent: false },
)((it) => {
  it.effect(
    "rechecks the reviewed terms, funds and reference before dispatch",
    () =>
      Effect.gen(function* () {
        const { key, wallet, terms, approval, submit, quote } = yield* review;
        assertTagged(yield* quote, "SwapDraft");
        assertTagged(
          yield* wallet.swap(
            { ...terms, netOutput: PositiveAmount.make(11_000_000n) },
            approval,
          ),
          "SwapMismatch",
        );
        assertTagged(
          yield* Wallet.use((w) => w.swap(terms, approval)).pipe(
            Effect.provide(
              Layer.fresh(walletWith(undefined, undefined, market(false))),
            ),
          ),
          "ReferenceUnavailable",
        );
        fundHolder(key, { sequence: "1001" });
        assertTagged(yield* submit, "SwapMismatch");
        fundHolder(key, { balance: Option.none() });
        assertTagged(yield* submit, "InsufficientFunds");
        yield* Database.use((db) =>
          db
            .update(swaps)
            .set({ expiresAt: new Date(0) })
            .where(eq(swaps.id, terms.route)),
        );
        assertTagged(yield* submit, "SwapExpired");
        expect(world.submitted).toEqual([]);

        const unsent = yield* wallet.swapReceipt(terms.wallet, terms.route);

        assertTagged(unsent, "SwapReceipt");
        assertTagged(unsent.state, "SwapExpired");
      }),
  );

  it.effect(
    "bounds an exact receipt by available XLM and records the actual debit",
    () =>
      Effect.gen(function* () {
        const {
          key,
          wallet,
          terms: full,
          submit,
          quote,
          order,
        } = yield* reviewing(true);

        const address = addressOf(key);

        const atPrice = (estimate: string) =>
          Wallet.use((w) =>
            w.draftSwap({ ...order, wallet: address, network: "testnet" }),
          ).pipe(
            Effect.provide(
              Layer.fresh(
                walletWith(undefined, undefined, market(true, estimate)),
              ),
            ),
          );

        assertTagged(yield* atPrice("10.21"), "PoorStartingPrice");
        const near = yield* atPrice("10.2");
        assertTagged(near, "SwapDraft");
        expect(near.terms.sendMax).toBe(102_040_816n);
        expect(full.sendMax).toBe(100_500_001n);
        fundHolder(key, { nativeBalance: 100_200_000n });
        assertTagged(yield* submit, "InsufficientFunds");
        const draft = yield* quote;
        assertTagged(draft, "SwapDraft");
        const { terms } = draft;
        const approval = approve(draft.request, key);
        assertTagged(
          yield* wallet.swap(
            { ...terms, sendMax: PositiveAmount.make(100_200_001n) },
            approval,
          ),
          "SwapMismatch",
        );
        world.submitted.length = 0;
        assertTagged(yield* wallet.swap(terms, approval), "SwapPending");
        const [sealed] = world.submitted;

        if (!sealed) throw new Error("Missing submission");

        const inner = new FeeBumpTransaction(sealed.envelope, Networks.TESTNET)
          .innerTransaction;

        expect(inner.operations).toMatchObject([
          {
            type: "pathPaymentStrictReceive",
            sendMax: "10.0200000",
            destAmount: "10.0000000",
            destination: address,
          },
        ]);

        const asset = new Asset(
          "USDC",
          networkProfile.stellar.usdcIssuer,
        ).toXDRObject();

        const last = new xdr.SimplePaymentResult({
          destination: xdr.PublicKey.publicKeyTypeEd25519(key.rawPublicKey()),
          asset,
          amount: 100_000_000n,
        });

        const offers = [
          xdr.ClaimAtom.claimAtomTypeLiquidityPool(
            new xdr.ClaimLiquidityAtom({
              liquidityPoolId: xdr.PoolId.fromXdrObject(new Uint8Array(32)),
              assetBought: xdr.Asset.assetTypeNative(),
              amountBought: 99_000_000n,
              assetSold: asset,
              amountSold: last.amount,
            }),
          ),
        ];

        const fill =
          xdr.PathPaymentStrictReceiveResult.pathPaymentStrictReceiveSuccess(
            new xdr.PathPaymentStrictReceiveResultSuccess({ offers, last }),
          );

        const success = xdr.TransactionResultResult.txSuccess([
          xdr.OperationResult.opInner(
            xdr.OperationResultTr.pathPaymentStrictReceive(fill),
          ),
        ]);

        const recovered = walletWithChain(() => ({
          settlement: (pending) =>
            resolveSettlement(pending, {
              account: () => Effect.succeedNone,
              transaction: () =>
                Effect.succeed({
                  status: "SUCCESS",
                  latestLedger: 101,
                  latestLedgerCloseTime: terms.maxTime,
                  oldestLedgerCloseTime: terms.maxTime - 100,
                  createdAt: terms.maxTime - 1,
                  resultXdr: resultXdr(success),
                }),
            }),
        }));

        yield* attend(new ReconcileSwap({ id: terms.route })).pipe(
          Effect.provide(recovered),
        );
        const receipt = yield* wallet.swap(terms, Option.none());
        assertTagged(receipt, "SwapSettled");
        expect(receipt.spent).toBe(99_000_000n);
        expect((yield* activityOf(wallet, address)).entries).toMatchObject([
          { input: 99_000_000n, received: 100_000_000n },
        ]);
      }),
  );

  it.effect("races a send and a swap for one wallet sequence", () =>
    Effect.gen(function* () {
      const { key, submit } = yield* review;
      const order = selfOrder(key);
      const draft = yield* draftTransfer(order);

      const [payment, swap] = yield* Effect.all(
        [send(order, approve(draft.request, key)), submit],
        { concurrency: "unbounded" },
      );

      expect([
        ["Pending", "SlotOccupied"],
        ["TransferDraft", "SwapPending"],
      ]).toContainEqual([payment._tag, swap._tag]);
      expect(world.submitted).toHaveLength(1);
    }),
  );

  it.effect.each(["inner", "outer"])(
    "recovers the better fill from the %s hash after interruption and expiry",
    (lookup) =>
      Effect.gen(function* () {
        const { key, terms, submit, wallet } = yield* review;
        world.failSubmit = true;

        const replies = yield* Effect.all([submit, submit], {
          concurrency: "unbounded",
        });

        expect(replies.map((reply) => reply._tag)).toEqual([
          "SwapPending",
          "SwapPending",
        ]);
        world.failSubmit = false;

        const work = world.queued.find(
          (item) => item instanceof ReconcileSwap && item.id === terms.route,
        );

        if (!work) throw new Error("Missing swap recovery work");
        yield* Effect.all([attend(work), submit], {
          concurrency: "unbounded",
        });
        const [first, retry] = world.submitted;

        if (!first) throw new Error("Missing swap submission");
        expect(retry).toEqual(first);
        const opening = assetOrder(key, OpenTrustline.make({ asset: euro }));
        const draft = yield* manage(opening);
        assertTagged(draft, "AssetDraft");
        assertTagged(
          yield* manage(opening, approve(draft.request, key)),
          "AssetDraft",
        );

        const inner = new FeeBumpTransaction(first.envelope, Networks.TESTNET)
          .innerTransaction;

        const last = new xdr.SimplePaymentResult({
          destination: xdr.PublicKey.publicKeyTypeEd25519(key.rawPublicKey()),
          asset: xdr.Asset.assetTypeNative(),
          amount: 10_500_000n,
        });

        const fill =
          xdr.PathPaymentStrictSendResult.pathPaymentStrictSendSuccess(
            new xdr.PathPaymentStrictSendResultSuccess({ offers: [], last }),
          );

        const window = {
          latestLedger: 104,
          latestLedgerCloseTime: terms.maxTime + 60,
          oldestLedgerCloseTime: terms.maxTime - 100,
        };

        const success =
          lookup === "inner"
            ? xdr.TransactionResultResult.txSuccess([operation(fill)])
            : xdr.TransactionResultResult.txFeeBumpInnerSuccess(
                new xdr.InnerTransactionResultPair({
                  transactionHash: inner.hash(),
                  result: new xdr.InnerTransactionResult({
                    feeCharged: 100n,
                    result: xdr.InnerTransactionResultResult.txSuccess([
                      operation(fill),
                    ]),
                    ext: xdr.TransactionResultExt.v0(),
                  }),
                }),
              );

        const target =
          lookup === "inner" ? bytesToHex(inner.hash()) : first.hash;

        const recovered = walletWithChain(() => ({
          settlement: (sealed) =>
            resolveSettlement(sealed, {
              account: () => Effect.succeedNone,
              transaction: (hash) =>
                hash === target
                  ? Effect.succeed({
                      ...window,
                      status: "SUCCESS",
                      createdAt: terms.maxTime - 1,
                      resultXdr: resultXdr(success),
                    })
                  : Effect.succeed({ ...window, status: "NOT_FOUND" }),
            }),
        }));

        const closedAt = DateTime.makeUnsafe((terms.maxTime - 1) * 1000);
        const from = addressOf(Keypair.random());

        const payment = (hash: string, amount: bigint) =>
          AssetEvent.Payment({
            eventId: crypto.randomUUID(),
            from,
            to: terms.wallet,
            asset: nativeAsset,
            amount,
            hash,
            closedAt,
          });

        const deposit = payment(crypto.randomUUID(), 7n);
        const events = [payment(target, 10_500_000n), deposit];

        const scan = (batch: ReadonlyArray<AssetEvent>) =>
          Deposits.use((store) => store.store(batch, Option.none()));

        const activity = activityOf(wallet, terms.wallet).pipe(
          Effect.map((page) => page.entries),
        );

        yield* scan(lookup === "inner" ? events : [deposit]);
        const before = yield* activity;
        expect(before.map((entry) => entry._tag)).toEqual(["DepositActivity"]);
        yield* sweep.pipe(Effect.provide(recovered));
        yield* scan(events);
        yield* scan(events);
        const entries = yield* activity;
        expect(entries).toHaveLength(2);
        const exchange = entries.find((entry) => entry.id === terms.route);

        expect(exchange?._tag).toBe("SwapActivity");
        expect(exchange).toMatchObject({
          createdAt: closedAt,
          source: baseAsset,
          input: 10_000_000n,
          destination: nativeAsset,
          received: 10_500_000n,
        });
        expect(
          entries.find((entry) => entry instanceof DepositActivity)?.amount,
        ).toBe(7n);

        const receipt = yield* wallet.swap(terms, Option.none());

        assertTagged(receipt, "SwapSettled");
        expect(receipt.received).toBe(10_500_000n);
        expect(world.submitted).toEqual([first, first]);
      }),
  );

  it.effect.each(["expired", "rejected", "belowMinimum", "aboveMaximum"])(
    "releases the wallet sequence after a swap is %s",
    (reason) =>
      Effect.gen(function* () {
        const { key, terms, submit, wallet } = yield* reviewing(
          reason === "aboveMaximum",
        );

        const order = selfOrder(key);
        const draft = yield* draftTransfer(order);
        yield* submit;

        world.holdings.set(
          terms.wallet,
          holdingsFor(terms.wallet, {
            nativeTotal: PositiveAmount.make(30_000_000n),
            native: PositiveAmount.make(20_000_000n),
            lines: [
              {
                ...euroLine("50000000"),
                asset: baseAsset,
                spendable: PositiveAmount.make(40_000_000n),
              },
            ],
          }),
        );

        const during = yield* wallet.swapFunds(terms.wallet);

        world.holdings.delete(terms.wallet);

        assertTagged(during, "SwapFunds");
        expect(during.unresolved).toEqual(Option.some(terms.route));
        expect(during.balances).toEqual([
          { asset: nativeAsset, spendable: 20_000_000n },
          { asset: baseAsset, spendable: 40_000_000n },
        ]);
        assertTagged(
          yield* wallet.swapReceipt(addressOf(Keypair.random()), terms.route),
          "SwapExpired",
        );

        const failure = xdr.InnerTransactionResultResult.txFailed([
          reason === "aboveMaximum"
            ? xdr.OperationResult.opInner(
                xdr.OperationResultTr.pathPaymentStrictReceive(
                  xdr.PathPaymentStrictReceiveResult.pathPaymentStrictReceiveOverSendmax(),
                ),
              )
            : operation(
                reason === "belowMinimum"
                  ? xdr.PathPaymentStrictSendResult.pathPaymentStrictSendUnderDestmin()
                  : xdr.PathPaymentStrictSendResult.pathPaymentStrictSendTooFewOffers(),
              ),
        ]);

        const result = xdr.TransactionResultResult.txFeeBumpInnerFailed(
          new xdr.InnerTransactionResultPair({
            transactionHash: new Uint8Array(32),
            result: new xdr.InnerTransactionResult({
              feeCharged: 100n,
              result: failure,
              ext: xdr.TransactionResultExt.v0(),
            }),
          }),
        );

        const failed = walletWithChain(() => ({
          settlement: (sealed) =>
            resolveSettlement(sealed, {
              account: () => Effect.succeed(Option.some(accountState())),
              transaction: () =>
                Effect.succeed({
                  status: reason === "expired" ? "NOT_FOUND" : "FAILED",
                  latestLedger: 100,
                  latestLedgerCloseTime: terms.maxTime + 1,
                  oldestLedgerCloseTime: terms.maxTime - 100,
                  resultXdr: resultXdr(result),
                }),
            }),
        }));

        yield* attend(new ReconcileSwap({ id: terms.route })).pipe(
          Effect.provide(failed),
        );

        const receipt = yield* wallet.swapReceipt(terms.wallet, terms.route);

        assertTagged(receipt, "SwapReceipt");
        assertTagged(receipt.state, "SwapFailed");
        expect(receipt.state.reason).toBe(reason);

        const after = yield* wallet.swapFunds(terms.wallet);

        assertTagged(after, "SwapFunds");
        expect(after.unresolved).toEqual(Option.none());
        expect((yield* activityOf(wallet, terms.wallet)).entries).toEqual([]);
        assertTagged(
          yield* send(order, approve(draft.request, key)),
          "Pending",
        );
      }),
  );
});
