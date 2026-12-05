import { expect, it } from "@effect/vitest";
import {
  Address,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as TestClock from "effect/testing/TestClock";
import {
  EvmAddress,
  YieldRouteDisabled,
  YieldRouteIncomplete,
  YieldRouteMismatched,
  YieldRouteUnreachable,
  YieldRouteVerified,
} from "../src/contract";
import {
  type NetworkProfile,
  networkProfiles,
} from "../src/contract/network-profile";
import { WalletSettings } from "../src/server/settings.server";
import { YieldRoute } from "../src/server/YieldRoute.server";
import { bodyText, httpClientAnswering, jsonResponse } from "./http-answering";
import { rpcOk, testRpcUrl } from "./rpc-answering";

const usdcContract = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

const transmitterValue =
  "AAAAEgAAAAFT5kxKVk39vYPIkskWI/jgRiOFUM/xGHKvLeKcUQigCg==";

const stellarViews = new Map([
  [
    `${usdcContract}.name`,
    nativeToScVal(
      "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      { type: "string" },
    ).toXDR("base64"),
  ],
  [`${usdcContract}.decimals`, "AAAAAwAAAAc="],
  [
    "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY.get_local_domain",
    "AAAAAwAAABs=",
  ],
  [
    "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP.get_local_message_transmitter",
    transmitterValue,
  ],
  [
    "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP.get_remote_token_messenger",
    "AAAADQAAACAAAAAAAAAAAAAAAACP5rmZ3GgMz91b9+sJdCGL4lQtqg==",
  ],
  [
    "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP.get_local_token",
    "AAAAEgAAAAFQRc1ewHKado/VrQJQWFLfTwKNzoMOWsUiCbpISDsvAQ==",
  ],
  [
    "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ.get_message_transmitter",
    transmitterValue,
  ],
  [
    "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ.get_token_messenger_minter",
    "AAAAEgAAAAHab57geGyBI0TYKBfvGbZItK8SD4vRC/ZY5rmerP8kuA==",
  ],
]);

const evmWord = (hex: string) => `0x${hex.padStart(64, "0")}`;

const usdc = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
const tokenMessenger = "0x8fe6b999dc680ccfdd5bf7eb0974218be2542daa";
const messageTransmitter = "0xe737e5cebeeba77efe34d4aa090756590b1ce275";
const tokenMinter = "0xb43db544e2c27092c107639ad201b3defabcf192";
const vault = "0x55667a441fa5df209167b9738fb04f78baa94c21";

const stellarDomainWord = "1b".padStart(64, "0");

const baseViews = new Map([
  [`${usdc}0x313ce567`, evmWord("6")],
  [`${messageTransmitter}0x8d3638f4`, evmWord("6")],
  [`${tokenMessenger}0x2c121921`, evmWord(messageTransmitter.slice(2))],
  [`${tokenMessenger}0xcb75c11c`, evmWord(tokenMinter.slice(2))],
  [
    `${tokenMessenger}0x82a5e665${stellarDomainWord}`,
    "0xda6f9ee0786c812344d82817ef19b648b4af120f8bd10bf658e6b99eacff24b8",
  ],
  [
    `${tokenMinter}0x78a0565e${stellarDomainWord}5045cd5ec0729a768fd5ad02505852df4f028dce830e5ac52209ba48483b2f01`,
    evmWord(usdc.slice(2)),
  ],
  [`${vault}0x38d52e0f`, evmWord(usdc.slice(2))],
  [`${vault}0x4cdad506${"25fd".padStart(64, "0")}`, evmWord("5f5da1f")],
]);

const previewDepositCall = `${vault}0xef8b30f7`;

type CodeAnswer =
  | { readonly result: string | null }
  | { readonly error: { readonly code: number } };

const deployedCode: CodeAnswer = { result: "0x6080" };

const implementationAddress = EvmAddress.make(
  "0x1111111111111111111111111111111111111111",
);

const standardQuotes =
  '[{"finalityThreshold":1000,"minimumFee":1.3},{"finalityThreshold":2000,"minimumFee":0}]';

interface Services {
  readonly passphrase: string;
  readonly missingContracts: number;
  readonly stellar: ReadonlyMap<string, string>;
  readonly base: ReadonlyMap<string, string>;
  readonly baseStatus: number;
  readonly firstBaseRequestLimit: "none" | "batch" | "items";
  readonly implementationCode: CodeAnswer;
  readonly quotes: string;
}

const healthy: Services = {
  passphrase: Networks.TESTNET,
  missingContracts: 0,
  stellar: stellarViews,
  base: baseViews,
  baseStatus: 200,
  firstBaseRequestLimit: "none",
  implementationCode: deployedCode,
  quotes: standardQuotes,
};

const StellarCall = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ method: Schema.Literal("getNetwork") }),
    Schema.Struct({
      method: Schema.Literal("getLedgerEntries"),
      params: Schema.Struct({ keys: Schema.Array(Schema.String) }),
    }),
    Schema.Struct({
      method: Schema.Literal("simulateTransaction"),
      params: Schema.Struct({ transaction: Schema.String }),
    }),
  ]),
);

const BaseBatch = Schema.fromJsonString(
  Schema.Array(
    Schema.Union([
      Schema.Struct({ id: Schema.Int, method: Schema.Literal("eth_chainId") }),
      Schema.Struct({
        id: Schema.Int,
        method: Schema.Literal("eth_getCode"),
        params: Schema.Tuple([Schema.String, Schema.String]),
      }),
      Schema.Struct({
        id: Schema.Int,
        method: Schema.Literal("eth_call"),
        params: Schema.Tuple([
          Schema.Struct({ to: Schema.String, data: Schema.String }),
          Schema.String,
        ]),
      }),
    ]),
  ),
);

const viewOf = (transaction: string) => {
  const [operation] = TransactionBuilder.fromXDR(
    transaction,
    Networks.TESTNET,
  ).operations;

  if (
    operation?.type !== "invokeHostFunction" ||
    !(operation.func instanceof xdr.HostFunctionInvokeContract)
  )
    throw new Error("Expected a contract view");

  const invocation = operation.func.invokeContract;

  return `${Address.fromScAddress(invocation.contractAddress).toString()}.${invocation.functionName.toString()}`;
};

const stellarReply = (services: Services, request: string) => {
  const call = Schema.decodeSync(StellarCall)(request);

  if (call.method === "getNetwork")
    return rpcOk({ passphrase: services.passphrase });

  if (call.method === "getLedgerEntries")
    return rpcOk({
      latestLedger: 1,
      entries: call.params.keys
        .slice(services.missingContracts)
        .map(() => ({ xdr: "AAAA" })),
    });

  const value = services.stellar.get(viewOf(call.params.transaction));

  return rpcOk(
    value === undefined
      ? { error: "HostError: Error(WasmVm, MissingValue)", latestLedger: 1 }
      : { results: [{ xdr: value }], latestLedger: 1 },
  );
};

const baseAnswer = (
  services: Services,
  query: (typeof BaseBatch.Type)[number],
) => {
  if (query.method === "eth_chainId") return { result: "0x14a34" };

  if (query.method === "eth_getCode") {
    const [address] = query.params;

    return address === implementationAddress
      ? services.implementationCode
      : { result: "0x" };
  }

  const [{ to, data }] = query.params;
  const call = `${to.toLowerCase()}${data}`;

  if (
    call.startsWith(previewDepositCall) &&
    BigInt(`0x${call.slice(previewDepositCall.length)}`) > 0n
  )
    return { result: evmWord("25fd") };

  return { result: services.base.get(call) ?? "0x" };
};

const rateLimitError = {
  code: -32007,
  message: "25/second request limit reached",
};

const baseReply = (services: Services, request: string, limited: boolean) =>
  JSON.stringify(
    Schema.decodeSync(BaseBatch)(request).map((query) => ({
      jsonrpc: "2.0",
      id: query.id,
      ...(limited && query.id % 2 === 0
        ? { error: rateLimitError }
        : baseAnswer(services, query)),
    })),
  );

const reply = (
  services: Services,
  request: HttpClientRequest.HttpClientRequest,
  baseRequestNumber: number,
) => {
  if (request.url === testRpcUrl)
    return jsonResponse(stellarReply(services, bodyText(request)));

  if (request.url === "https://sepolia.base.org") {
    const limit =
      baseRequestNumber === 1 ? services.firstBaseRequestLimit : "none";

    return limit === "batch"
      ? new Response(JSON.stringify(rateLimitError), { status: 429 })
      : new Response(
          baseReply(services, bodyText(request), limit === "items"),
          {
            status: services.baseStatus,
          },
        );
  }

  if (
    request.url ===
      "https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/27/6" ||
    request.url === "https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/6/27"
  )
    return jsonResponse(services.quotes);

  return new Response("", { status: 500 });
};

const answering = (services: Services) => {
  let baseRequests = 0;

  return httpClientAnswering((request) =>
    Effect.sync(() => {
      if (request.url === "https://sepolia.base.org") baseRequests += 1;

      return reply(services, request, baseRequests);
    }),
  );
};

const availability = (
  profile: NetworkProfile,
  http: Layer.Layer<HttpClient.HttpClient>,
) =>
  Effect.gen(function* () {
    const verifying = yield* YieldRoute.use((route) => route.availability).pipe(
      Effect.forkChild,
    );

    yield* TestClock.adjust("2 seconds");

    return yield* Fiber.join(verifying);
  }).pipe(
    Effect.provide(
      YieldRoute.layerFor(profile).pipe(
        Layer.provide(http),
        Layer.provide(
          Layer.succeed(WalletSettings, {
            rpcUrl: testRpcUrl,
            reserveSponsorSecret: Redacted.make("unused"),
            feePayerSecret: Redacted.make("unused"),
            passkeyOrigins: [],
            humanCheckSecret: Redacted.make("unused"),
            sessionSecret: Redacted.make("unused"),
          }),
        ),
      ),
    ),
  );

const { testnet, mainnet } = networkProfiles;

const withImplementation = (
  delegationImplementation: Option.Option<EvmAddress>,
): NetworkProfile => ({
  ...testnet,
  yieldRoute: {
    ...testnet.yieldRoute,
    base: { ...testnet.yieldRoute.base, delegationImplementation },
  },
});

const delegating = withImplementation(Option.some(implementationAddress));

const delegationCases: ReadonlyArray<{
  readonly name: string;
  readonly profile: NetworkProfile;
  readonly implementationCode: CodeAnswer;
  readonly delegationImplementation: YieldRouteVerified["delegationImplementation"];
}> = [
  {
    name: "none is configured",
    profile: withImplementation(Option.none()),
    implementationCode: deployedCode,
    delegationImplementation: "unavailable",
  },
  {
    name: "the configured one is deployed",
    profile: delegating,
    implementationCode: deployedCode,
    delegationImplementation: "available",
  },
  {
    name: "the configured one has no code",
    profile: delegating,
    implementationCode: { result: "0x" },
    delegationImplementation: "unavailable",
  },
  {
    name: "its lookup answers less than a byte of code",
    profile: delegating,
    implementationCode: { result: "0x0" },
    delegationImplementation: "unavailable",
  },
  {
    name: "its lookup answers nothing readable",
    profile: delegating,
    implementationCode: { result: null },
    delegationImplementation: "unavailable",
  },
  {
    name: "its lookup is refused",
    profile: delegating,
    implementationCode: { error: { code: -32000 } },
    delegationImplementation: "unavailable",
  },
];

it.effect.each(delegationCases)(
  "verifies the testnet route and reports the delegation implementation when $name",
  ({ profile, implementationCode, delegationImplementation }) =>
    Effect.gen(function* () {
      expect(
        yield* availability(
          profile,
          answering({ ...healthy, implementationCode }),
        ),
      ).toEqual(new YieldRouteVerified({ delegationImplementation }));
    }),
);

const replacing = (
  views: ReadonlyMap<string, string>,
  key: string,
  value: string,
) => new Map([...views, [key, value]]);

it.effect.each([
  { name: "a whole batch", limit: "batch" as const },
  { name: "some replies of a batch", limit: "items" as const },
])(
  "verifies the route after the Base endpoint rate-limits $name",
  ({ limit }) =>
    Effect.gen(function* () {
      expect(
        yield* availability(
          delegating,
          answering({ ...healthy, firstBaseRequestLimit: limit }),
        ),
      ).toEqual(
        new YieldRouteVerified({ delegationImplementation: "available" }),
      );
    }),
);

it.effect.each([
  {
    name: "the endpoint serves another Stellar network",
    services: { ...healthy, passphrase: Networks.PUBLIC },
    expected: new YieldRouteMismatched({ check: "stellar_network" }),
  },
  {
    name: "a Stellar contract is not deployed",
    services: { ...healthy, missingContracts: 1 },
    expected: new YieldRouteIncomplete({ check: "stellar_contracts" }),
  },
  {
    name: "a Stellar contract cannot answer a view",
    services: {
      ...healthy,
      stellar: new Map(
        [...stellarViews].filter(([key]) => !key.endsWith("get_local_token")),
      ),
    },
    expected: new YieldRouteIncomplete({ check: "stellar_bridge" }),
  },
  {
    name: "the Stellar bridge points at another transmitter",
    services: {
      ...healthy,
      stellar: replacing(
        stellarViews,
        "CA66Q2WFBND6V4UEB7RD4SAXSVIWMD6RA4X3U32ELVFGXV5PJK4T4VSZ.get_message_transmitter",
        "AAAAEgAAAAHab57geGyBI0TYKBfvGbZItK8SD4vRC/ZY5rmerP8kuA==",
      ),
    },
    expected: new YieldRouteMismatched({ check: "stellar_bridge" }),
  },
  {
    name: "the vault holds another asset",
    services: {
      ...healthy,
      base: replacing(baseViews, `${vault}0x38d52e0f`, evmWord("1")),
    },
    expected: new YieldRouteMismatched({ check: "vault_asset" }),
  },
  {
    name: "the vault previews nothing back",
    services: {
      ...healthy,
      base: replacing(
        baseViews,
        `${vault}0x4cdad506${"25fd".padStart(64, "0")}`,
        evmWord("0"),
      ),
    },
    expected: new YieldRouteIncomplete({ check: "vault_previews" }),
  },
  {
    name: "the route has no standard quote",
    services: {
      ...healthy,
      quotes: '[{"finalityThreshold":1000,"minimumFee":1.3}]',
    },
    expected: new YieldRouteIncomplete({ check: "route_quote" }),
  },
  {
    name: "the Base endpoint refuses the read",
    services: { ...healthy, baseStatus: 429 },
    expected: new YieldRouteUnreachable(),
  },
])("offers no route when $name", ({ services, expected }) =>
  Effect.gen(function* () {
    expect(yield* availability(testnet, answering(services))).toEqual(expected);
  }),
);

it.effect("keeps mainnet disabled without contacting any service", () =>
  Effect.gen(function* () {
    expect(
      yield* availability(
        mainnet,
        httpClientAnswering(() => Effect.die(new Error("Contacted a service"))),
      ),
    ).toEqual(new YieldRouteDisabled());
  }),
);
