import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import {
  type YieldRouteCheck,
  type YieldRouteFault,
  YieldRouteIncomplete,
  YieldRouteMismatched,
  YieldRouteUnreachable,
  type YieldRouteVerified,
} from "../contract";
import type { BaseRouteProfile } from "../contract/network-profile";

const executionReverted = 3;

const rateLimitedStatus = 429;

const rateLimitedCode = -32_007;

const rateLimitBackoff = [250, 500, 1000].map((millis) =>
  Duration.millis(millis),
);

const usdcDecimals = 6n;

const previewedAssets = 100_000_000n;

const HexData = Schema.String.check(Schema.isPattern(/^0x[0-9a-fA-F]*$/u));

const deployedCode = /^0x(?:[0-9a-f]{2})+$/iu;

const Reply = Schema.Union([
  Schema.Struct({ id: Schema.Int, result: HexData }),
  Schema.Struct({ id: Schema.Int, error: Schema.Struct({ code: Schema.Int }) }),
  Schema.Struct({ id: Schema.Int }),
]);

const BatchReply = Schema.fromJsonString(Schema.Array(Reply));

interface Query {
  readonly method: string;
  readonly params: ReadonlyArray<
    string | { readonly to: string; readonly data: string }
  >;
}

interface Entry {
  readonly id: number;
  readonly query: Query;
}

interface Expectation {
  readonly check: YieldRouteCheck;
  readonly query: Query;
  readonly accepts: (result: string) => boolean;
}

type DelegationImplementation = YieldRouteVerified["delegationImplementation"];

interface RemoteEndpoint {
  readonly domain: number;
  readonly tokenMessenger: string;
  readonly usdc: string;
}

const word = (hex: string) => hex.toLowerCase().padStart(64, "0");

const addressWord = (address: string) => word(address.slice(2));

const uintWord = (value: bigint) => word(value.toString(16));

const chainIdQuery: Query = { method: "eth_chainId", params: [] };

const codeQuery = (address: string): Query => ({
  method: "eth_getCode",
  params: [address, "latest"],
});

const callQuery = (
  to: string,
  signature: string,
  ...words: ReadonlyArray<string>
): Query => {
  const selector = bytesToHex(keccak_256(utf8ToBytes(signature)).slice(0, 4));

  return {
    method: "eth_call",
    params: [{ to, data: `0x${selector}${words.join("")}` }, "latest"],
  };
};

const unreachable = <E>(cause: E) =>
  Effect.logWarning("Base RPC unreachable", cause).pipe(
    Effect.andThen(Effect.fail(new YieldRouteUnreachable())),
  );

const isRateLimited = (reply: (typeof BatchReply.Type)[number]) =>
  "error" in reply && reply.error.code === rateLimitedCode;

const baseRpc = (
  client: HttpClient.HttpClient,
  rpcUrl: string,
  deadline: Duration.Duration,
) => {
  const exchange = (
    entries: ReadonlyArray<Entry>,
  ): Effect.Effect<typeof BatchReply.Type, YieldRouteFault> =>
    HttpClientRequest.post(rpcUrl).pipe(
      HttpClientRequest.bodyJson(
        entries.map(({ id, query }) => ({ jsonrpc: "2.0", id, ...query })),
      ),
      Effect.flatMap(client.execute),
      Effect.flatMap((response) =>
        response.status === rateLimitedStatus
          ? response.text.pipe(
              Effect.as(
                entries.map(({ id }) => ({
                  id,
                  error: { code: rateLimitedCode },
                })),
              ),
            )
          : HttpClientResponse.filterStatusOk(response).pipe(
              Effect.flatMap((ok) => ok.text),
              Effect.flatMap(Schema.decodeEffect(BatchReply)),
            ),
      ),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout(deadline),
      Effect.catch(unreachable),
    );

  const resend = (
    entries: ReadonlyArray<Entry>,
    backoff: ReadonlyArray<Duration.Duration>,
  ): Effect.Effect<typeof BatchReply.Type, YieldRouteFault> =>
    exchange(entries).pipe(
      Effect.flatMap((replies) => {
        const [delay, ...remaining] = backoff;

        const refused = new Set(
          replies.filter(isRateLimited).map(({ id }) => id),
        );

        const retrying = entries.filter(({ id }) => refused.has(id));

        if (delay === undefined || retrying.length === 0)
          return Effect.succeed(replies);

        return Effect.sleep(delay).pipe(
          Effect.andThen(resend(retrying, remaining)),
          Effect.map((retried) => [
            ...replies.filter(({ id }) => !refused.has(id)),
            ...retried,
          ]),
        );
      }),
    );

  const send = (queries: ReadonlyArray<Query>) =>
    resend(
      queries.map((query, id) => ({ id, query })),
      rateLimitBackoff,
    );

  const answered = (
    replies: typeof BatchReply.Type,
    id: number,
    check: YieldRouteCheck,
  ): Effect.Effect<string, YieldRouteFault> => {
    const reply = replies.find((candidate) => candidate.id === id);

    if (reply !== undefined && "result" in reply)
      return Effect.succeed(reply.result.toLowerCase());

    return reply !== undefined &&
      "error" in reply &&
      reply.error.code === executionReverted
      ? Effect.fail(new YieldRouteIncomplete({ check }))
      : unreachable(reply ?? "Missing batch reply");
  };

  return { send, answered };
};

const returning = (
  check: YieldRouteCheck,
  query: Query,
  expected: string,
): Expectation => ({
  check,
  query,
  accepts: (result) => result === `0x${expected}`,
});

const routeExpectations = (
  base: BaseRouteProfile,
  remote: RemoteEndpoint,
): ReadonlyArray<Expectation> => {
  const remoteDomain = uintWord(BigInt(remote.domain));

  return [
    {
      check: "base_network",
      query: chainIdQuery,
      accepts: (result) => result === `0x${base.chainId.toString(16)}`,
    },
    returning(
      "base_usdc",
      callQuery(base.usdc, "decimals()"),
      uintWord(usdcDecimals),
    ),
    returning(
      "base_bridge",
      callQuery(base.messageTransmitter, "localDomain()"),
      uintWord(BigInt(base.domain)),
    ),
    returning(
      "base_bridge",
      callQuery(base.tokenMessenger, "localMessageTransmitter()"),
      addressWord(base.messageTransmitter),
    ),
    returning(
      "base_bridge",
      callQuery(base.tokenMessenger, "localMinter()"),
      addressWord(base.tokenMinter),
    ),
    returning(
      "base_bridge",
      callQuery(
        base.tokenMessenger,
        "remoteTokenMessengers(uint32)",
        remoteDomain,
      ),
      remote.tokenMessenger,
    ),
    returning(
      "base_bridge",
      callQuery(
        base.tokenMinter,
        "getLocalToken(uint32,bytes32)",
        remoteDomain,
        remote.usdc,
      ),
      addressWord(base.usdc),
    ),
    returning(
      "vault_asset",
      callQuery(base.vault, "asset()"),
      addressWord(base.usdc),
    ),
  ];
};

const positive = (
  result: string,
): Effect.Effect<bigint, YieldRouteIncomplete> =>
  result.length === 66 && BigInt(result) > 0n
    ? Effect.succeed(BigInt(result))
    : Effect.fail(new YieldRouteIncomplete({ check: "vault_previews" }));

export const verifyBaseRoute = Effect.fn("YieldRoute.verifyBaseRoute")(
  function* (
    client: HttpClient.HttpClient,
    base: BaseRouteProfile,
    remote: RemoteEndpoint,
    deadline: Duration.Duration,
  ): Effect.fn.Return<DelegationImplementation, YieldRouteFault> {
    const rpc = baseRpc(client, base.rpcUrl, deadline);
    const expectations = routeExpectations(base, remote);

    const depositPreview = callQuery(
      base.vault,
      "previewDeposit(uint256)",
      uintWord(previewedAssets),
    );

    const replies = yield* rpc.send([
      ...expectations.map(({ query }) => query),
      depositPreview,
    ]);

    for (const [id, { check, accepts }] of expectations.entries()) {
      const result = yield* rpc.answered(replies, id, check);

      if (!accepts(result))
        return yield* Effect.fail(
          result === "0x"
            ? new YieldRouteIncomplete({ check })
            : new YieldRouteMismatched({ check }),
        );
    }

    const shares = yield* positive(
      yield* rpc.answered(replies, expectations.length, "vault_previews"),
    );

    const followUp = yield* rpc.send([
      callQuery(base.vault, "previewRedeem(uint256)", uintWord(shares)),
      ...Option.toArray(Option.map(base.delegationImplementation, codeQuery)),
    ]);

    yield* positive(yield* rpc.answered(followUp, 0, "vault_previews"));

    const implemented = followUp.some(
      (reply) =>
        reply.id === 1 && "result" in reply && deployedCode.test(reply.result),
    );

    return implemented ? "available" : "unavailable";
  },
);
