import { Keypair, xdr } from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import { Chain } from "../src/server/Chain.server";
import { bodyText, httpClientAnswering, jsonResponse } from "./http-answering";
import {
  FeeCeiling,
  StroopsPerOperation,
} from "../src/stellar/fee-bids.server";
import {
  feePayerAccount,
  rotatedSigners,
  settingsFor,
  sponsorAccount,
} from "./stellar-settings";
import { dbLayer } from "./test-database";

export { bodyText, httpClientAnswering, jsonResponse };

const MethodReq = Schema.fromJsonString(
  Schema.Struct({ method: Schema.String }),
);

const KeysReq = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.Literal("getLedgerEntries"),
    params: Schema.Struct({ keys: Schema.Array(Schema.String) }),
  }),
);

const TxReq = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.Literal("getTransaction"),
    params: Schema.Struct({ hash: Schema.String }),
  }),
);

const SubmitReq = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.Literal("sendTransaction"),
    params: Schema.Struct({ transaction: Schema.String }),
  }),
);

export const testRpcUrl = "https://rpc.test";

export const rpcError = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  error: { code: -32603, message: "could not query captive core" },
});

export const rpcOk = <A>(result: A) =>
  JSON.stringify({ jsonrpc: "2.0", id: 1, result });

export const rpcMethod = (req: HttpClientRequest.HttpClientRequest) =>
  Schema.decodeSync(MethodReq)(bodyText(req)).method;

export const requestedLedgerKeys = (req: HttpClientRequest.HttpClientRequest) =>
  Schema.decodeSync(KeysReq)(bodyText(req)).params.keys;

export const submittedTransaction = (
  req: HttpClientRequest.HttpClientRequest,
) => Schema.decodeSync(SubmitReq)(bodyText(req)).params.transaction;

export const queriedHash = (req: HttpClientRequest.HttpClientRequest) =>
  Schema.decodeSync(TxReq)(bodyText(req)).params.hash;

export const rpcAnswering = (reply: (keys: ReadonlyArray<string>) => string) =>
  httpClientAnswering((req) =>
    Effect.succeed(jsonResponse(reply(requestedLedgerKeys(req)))),
  );

export const accountEntryXdr = (
  key: Keypair,
  seqNum: bigint,
  numSubEntries = 0,
  overrides: Partial<ConstructorParameters<typeof xdr.AccountEntry>[0]> = {},
) =>
  xdr.LedgerEntryData.account(
    new xdr.AccountEntry({
      accountId: key.xdrAccountId(),
      balance: 0n,
      seqNum,
      numSubEntries,
      inflationDest: null,
      flags: 0,
      homeDomain: "",
      thresholds: new Uint8Array([1, 0, 0, 0]),
      signers: [],
      ext: xdr.AccountEntryExt.v0(),
      ...overrides,
    }),
  ).toXDR("base64");

export const signedForBy = (
  account: Keypair,
  signer: Keypair,
  weight = 1,
  thresholds: ReadonlyArray<number> = [0, 1, 1, 1],
) => ({
  xdr: accountEntryXdr(account, 1n, 1, {
    thresholds: new Uint8Array(thresholds),
    signers: [
      new xdr.Signer({
        key: xdr.SignerKey.signerKeyTypeEd25519(signer.rawPublicKey()),
        weight,
      }),
    ],
  }),
});

export const operatingEntries = [
  signedForBy(sponsorAccount, rotatedSigners.reserveSponsor),
  signedForBy(feePayerAccount, rotatedSigners.feePayer),
];

export const feeStatsReply = (p90: string, latestLedger = 100) =>
  rpcOk({
    sorobanInclusionFee: { p90: "77" },
    inclusionFee: { p90 },
    latestLedger,
  });

export const cappedChain = (
  rpcUrl: string,
  ceiling: string,
  statistics: () => string,
  entries: ReadonlyArray<{ readonly xdr: string }> = operatingEntries,
) =>
  Layer.fresh(Chain.layer).pipe(
    Layer.provide(
      Layer.succeed(
        FeeCeiling,
        Schema.decodeSync(StroopsPerOperation)(ceiling),
      ),
    ),
    Layer.provide(settingsFor(rpcUrl)),
    Layer.provide(
      httpClientAnswering((req) =>
        Effect.sync(() =>
          jsonResponse(
            rpcMethod(req) === "getFeeStats"
              ? statistics()
              : rpcOk({ entries, latestLedger: 100 }),
          ),
        ),
      ),
    ),
    Layer.provide(dbLayer),
  );

export const chainWithHttp = (
  http: Layer.Layer<HttpClient.HttpClient>,
  signers = rotatedSigners,
) =>
  Chain.layer.pipe(
    Layer.provide(settingsFor(testRpcUrl, signers)),
    Layer.provide(http),
    Layer.provide(dbLayer),
  );

export const testnetReply = (method: string) =>
  Match.value(method).pipe(
    Match.when("getTransaction", () =>
      rpcOk({
        latestLedger: 5825076,
        latestLedgerCloseTime: "1795149020",
        oldestLedger: 5704117,
        oldestLedgerCloseTime: "1794544229",
        status: "NOT_FOUND",
        applicationOrder: 0,
        feeBump: false,
        events: {},
        ledger: 0,
        createdAt: "0",
      }),
    ),
    Match.when("getLedgerEntries", () =>
      rpcOk({ entries: [], latestLedger: 5825076 }),
    ),
    Match.orElse(() => rpcError),
  );
