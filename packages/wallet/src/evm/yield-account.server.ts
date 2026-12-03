import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import {
  type Hex,
  decodeFunctionResult,
  encodeFunctionData,
  formatTransactionRequest,
  getAddress,
} from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { LedgerUnreachable, type SavingsActivation } from "../contract";
import type { EvmAddress } from "../contract";
import type { BaseRouteProfile } from "../contract/network-profile";

const executionReverted = 3;

const delegationPrefix = "0xef0100";

const activationGasLimit = 300_000n;

const yieldAccountAbi = [
  {
    type: "function",
    name: "activate",
    stateMutability: "nonpayable",
    inputs: [
      { name: "stellarExit_", type: "string" },
      { name: "deadline", type: "uint256" },
      { name: "signature", type: "bytes" },
    ],
    outputs: [],
  },
  {
    type: "function",
    name: "stellarExit",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "string" }],
  },
] as const;

const HexData = Schema.TemplateLiteral(["0x", Schema.String]).check(
  Schema.isPattern(/^0x[0-9a-fA-F]*$/u),
);

const Quantity = Schema.TemplateLiteral(["0x", Schema.String]).check(
  Schema.isPattern(/^0x[0-9a-fA-F]+$/u),
);

const Reply = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ result: Schema.Unknown }),
    Schema.Struct({
      error: Schema.Struct({
        code: Schema.Int,
        data: Schema.optional(Schema.Unknown),
      }),
    }),
  ]),
);

const Block = Schema.Struct({ baseFeePerGas: Quantity });

const Receipt = Schema.NullOr(Schema.Struct({ status: Quantity }));

export class CallReverted extends Schema.TaggedError<CallReverted>()(
  "CallReverted",
  {},
) {}

export interface SubmittedActivation {
  readonly transaction: Hex;
}

const unreachable = <E>(cause: E) =>
  Effect.logWarning("Base RPC unreachable", cause).pipe(
    Effect.andThen(Effect.fail(new LedgerUnreachable())),
  );

export const yieldAccountLedger = (
  client: HttpClient.HttpClient,
  base: BaseRouteProfile,
  deadline: Duration.Duration,
) => {
  const call = <A, I>(
    method: string,
    params: ReadonlyArray<unknown>,
    result: Schema.Codec<A, I>,
  ): Effect.Effect<A, LedgerUnreachable | CallReverted> =>
    HttpClientRequest.post(base.rpcUrl).pipe(
      HttpClientRequest.bodyJson({ jsonrpc: "2.0", id: 1, method, params }),
      Effect.flatMap(client.execute),
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap((response) => response.text),
      Effect.flatMap(Schema.decodeEffect(Reply)),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout(deadline),
      Effect.catch(unreachable),
      Effect.flatMap(
        (reply): Effect.Effect<A, LedgerUnreachable | CallReverted> =>
          "result" in reply
            ? Schema.decodeUnknownEffect(result)(reply.result).pipe(
                Effect.catch(unreachable),
              )
            : reply.error.code === executionReverted
              ? Effect.fail(new CallReverted())
              : unreachable(reply.error),
      ),
    );

  const quantity = (method: string, params: ReadonlyArray<unknown>) =>
    call(method, params, Quantity).pipe(Effect.map((value) => BigInt(value)));

  const delegate = (account: EvmAddress) =>
    call("eth_getCode", [account, "latest"], HexData).pipe(
      Effect.map((code) =>
        code.length === 48 && code.toLowerCase().startsWith(delegationPrefix)
          ? Option.some(getAddress(`0x${code.slice(delegationPrefix.length)}`))
          : Option.none(),
      ),
    );

  const boundExit = (account: EvmAddress) =>
    call(
      "eth_call",
      [
        {
          to: account,
          data: encodeFunctionData({
            abi: yieldAccountAbi,
            functionName: "stellarExit",
          }),
        },
        "latest",
      ],
      HexData,
    ).pipe(
      Effect.flatMap((data) =>
        Effect.try({
          try: () =>
            decodeFunctionResult({
              abi: yieldAccountAbi,
              functionName: "stellarExit",
              data,
            }),
          catch: () => new CallReverted(),
        }),
      ),
    );

  const deployed = (contract: EvmAddress) =>
    call("eth_getCode", [contract, "latest"], HexData).pipe(
      Effect.map((code) => code !== "0x"),
    );

  const boundExitOf = Effect.fn("YieldAccount.boundExitOf")(function* (
    account: EvmAddress,
    implementation: EvmAddress,
  ) {
    const delegated = yield* delegate(account);

    if (
      Option.isNone(delegated) ||
      delegated.value !== getAddress(implementation)
    )
      return Option.none<string>();

    const stellarExit = yield* boundExit(account);

    return stellarExit === ""
      ? Option.none<string>()
      : Option.some(stellarExit);
  });

  const accountNonce = (account: EvmAddress) =>
    quantity("eth_getTransactionCount", [account, "latest"]).pipe(
      Effect.map(Number),
    );

  const submit = Effect.fn("YieldAccount.submitActivation")(function* (
    relayer: PrivateKeyAccount,
    activation: SavingsActivation,
  ) {
    const { authorization } = activation;

    const data = encodeFunctionData({
      abi: yieldAccountAbi,
      functionName: "activate",
      args: [
        activation.stellarExit,
        BigInt(activation.deadline),
        activation.signature,
      ],
    });

    const authorizationList = [
      {
        chainId: authorization.chainId,
        address: authorization.address,
        nonce: authorization.nonce,
        yParity: authorization.yParity,
        r: authorization.r,
        s: authorization.s,
      },
    ];

    const gas = yield* quantity("eth_estimateGas", [
      formatTransactionRequest({
        from: relayer.address,
        to: activation.account,
        data,
        authorizationList,
      }),
    ]);

    if (gas > activationGasLimit) return yield* Effect.fail(new CallReverted());

    const nonce = yield* quantity("eth_getTransactionCount", [
      relayer.address,
      "pending",
    ]);

    const block = yield* call("eth_getBlockByNumber", ["latest", false], Block);
    const tip = yield* quantity("eth_maxPriorityFeePerGas", []);

    const signed = yield* Effect.promise(() =>
      relayer.signTransaction({
        type: "eip7702",
        chainId: base.chainId,
        nonce: Number(nonce),
        to: activation.account,
        data,
        gas,
        maxPriorityFeePerGas: tip,
        maxFeePerGas: BigInt(block.baseFeePerGas) * 2n + tip,
        authorizationList,
      }),
    );

    return {
      transaction: yield* call("eth_sendRawTransaction", [signed], HexData),
    } satisfies SubmittedActivation;
  });

  const settled = (submitted: SubmittedActivation) =>
    call("eth_getTransactionReceipt", [submitted.transaction], Receipt).pipe(
      Effect.repeat({
        schedule: Schedule.spaced(Duration.seconds(2)),
        until: (receipt) => receipt !== null,
        times: 10,
      }),
    );

  return { boundExitOf, deployed, accountNonce, submit, settled };
};
