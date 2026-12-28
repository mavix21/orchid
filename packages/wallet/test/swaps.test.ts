import { expect, layer } from "@effect/vitest";
import {
  nativeToScVal,
  xdr,
  FeeBumpTransaction,
  Networks,
} from "@stellar/stellar-sdk";
import { bytesToHex } from "@noble/hashes/utils.js";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  baseAsset,
  nativeAsset,
  PositiveAmount,
  OpenTrustline,
} from "../src/contract";
import { networkProfile } from "../src/contract/network-profile";
import { Wallet } from "../src/server/Wallet.server";
import { resolveSettlement } from "../src/server/Chain.server";
import { ReconcileSwap } from "../src/server/work-queue.server";
import { httpClientAnswering, jsonResponse, rpcOk } from "./rpc-answering";
import {
  addressOf,
  approve,
  attend,
  assetOrder,
  draftTransfer,
  euro,
  fundedWallet,
  fundHolder,
  manage,
  selfOrder,
  send,
  sweep,
  useDisposableDatabase,
  walletTestLayer,
  walletWithChain,
  world,
} from "./stellar-harness";
import { assertTagged } from "./tagged";

useDisposableDatabase();

const market = (available = true) =>
  httpClientAnswering((request) =>
    Effect.sync(() => {
      if (request.method === "GET")
        return jsonResponse(
          JSON.stringify({
            _embedded: {
              records: [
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

const review = Effect.gen(function* () {
  const key = yield* fundedWallet();
  const wallet = yield* Wallet;

  const draft = yield* wallet
    .draftSwap({
      wallet: addressOf(key),
      network: "testnet",
      source: baseAsset,
      destination: nativeAsset,
      input: PositiveAmount.make(10_000_000n),
    })
    .pipe(Effect.provide(market()));

  assertTagged(draft, "SwapDraft");
  const approval = approve(draft.request, key);
  const submit = wallet.swap(draft.terms, approval);
  world.submitted.length = 0;

  return { key, wallet, terms: draft.terms, approval, submit };
});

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

layer(walletTestLayer, { excludeTestServices: true, concurrent: false })(
  (it) => {
    it.effect(
      "rechecks the reviewed terms, funds and reference before dispatch",
      () =>
        Effect.gen(function* () {
          const { key, wallet, terms, approval, submit } = yield* review;
          assertTagged(
            yield* wallet
              .swap(
                { ...terms, netOutput: PositiveAmount.make(11_000_000n) },
                approval,
              )
              .pipe(Effect.provide(market())),
            "SwapMismatch",
          );
          assertTagged(
            yield* submit.pipe(Effect.provide(market(false))),
            "ReferenceUnavailable",
          );
          fundHolder(key, { sequence: "1001" });
          assertTagged(
            yield* submit.pipe(Effect.provide(market())),
            "SwapMismatch",
          );
          fundHolder(key, { balance: Option.none() });
          assertTagged(
            yield* submit.pipe(Effect.provide(market())),
            "InsufficientFunds",
          );
          expect(world.submitted).toEqual([]);
        }),
    );

    it.effect("races a send and a swap for one wallet sequence", () =>
      Effect.gen(function* () {
        const { key, submit } = yield* review;
        const order = selfOrder(key);
        const draft = yield* draftTransfer(order);

        const [payment, swap] = yield* Effect.all(
          [
            send(order, approve(draft.request, key)),
            submit.pipe(Effect.provide(market())),
          ],
          { concurrency: "unbounded" },
        );

        expect([
          ["Pending", "SlotOccupied"],
          ["TransferDraft", "SwapPending"],
        ]).toContainEqual([payment._tag, swap._tag]);
        expect(world.submitted).toHaveLength(1);
      }),
    );

    it.effect(
      "resumes an interrupted fee bump once and records the better fill from the inner hash after expiry",
      () =>
        Effect.gen(function* () {
          const { key, terms, submit, wallet } = yield* review;
          world.failSubmit = true;
          const approved = submit.pipe(Effect.provide(market()));

          const replies = yield* Effect.all([approved, approved], {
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
          yield* Effect.all([attend(work), approved], {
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

          const recovered = walletWithChain(() => ({
            settlement: (sealed) =>
              resolveSettlement(sealed, {
                account: () => Effect.succeedNone,
                transaction: (hash) =>
                  hash === bytesToHex(inner.hash())
                    ? Effect.succeed({
                        ...window,
                        status: "SUCCESS",
                        createdAt: terms.maxTime - 1,
                        resultXdr: resultXdr(
                          xdr.TransactionResultResult.txSuccess([
                            operation(fill),
                          ]),
                        ),
                      })
                    : Effect.succeed({ ...window, status: "NOT_FOUND" }),
              }),
          }));

          yield* sweep.pipe(Effect.provide(recovered));

          const receipt = yield* wallet
            .swap(terms, Option.none())
            .pipe(Effect.provide(market(false)));

          assertTagged(receipt, "SwapSettled");
          expect(receipt.received).toBe(10_500_000n);
          expect(world.submitted).toEqual([first, first]);
        }),
    );

    it.effect(
      "releases the wallet sequence after a strict-send minimum failure",
      () =>
        Effect.gen(function* () {
          const { key, terms, submit, wallet } = yield* review;
          const order = selfOrder(key);
          const draft = yield* draftTransfer(order);
          yield* submit.pipe(Effect.provide(market()));

          const failure = xdr.InnerTransactionResultResult.txFailed([
            operation(
              xdr.PathPaymentStrictSendResult.pathPaymentStrictSendUnderDestmin(),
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
                account: () => Effect.succeedNone,
                transaction: () =>
                  Effect.succeed({
                    status: "FAILED",
                    latestLedger: 104,
                    latestLedgerCloseTime: terms.maxTime,
                    oldestLedgerCloseTime: terms.maxTime - 100,
                    resultXdr: resultXdr(result),
                  }),
              }),
          }));

          yield* attend(new ReconcileSwap({ id: terms.route })).pipe(
            Effect.provide(failed),
          );

          const receipt = yield* wallet
            .swap(terms, Option.none())
            .pipe(Effect.provide(market()));

          assertTagged(receipt, "SwapFailed");
          expect(receipt.reason).toBe("belowMinimum");
          assertTagged(
            yield* send(order, approve(draft.request, key)),
            "Pending",
          );
        }),
    );
  },
);
