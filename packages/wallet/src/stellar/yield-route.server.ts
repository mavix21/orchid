import {
  Account,
  Address,
  Asset,
  Contract,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type YieldRouteCheck,
  type YieldRouteFault,
  YieldRouteIncomplete,
  YieldRouteMismatched,
  YieldRouteUnreachable,
  baseAsset,
} from "../contract";
import type { NetworkProfile } from "../contract/network-profile";
import { ChainUnreachable } from "../server/chain-errors.server";
import { rpcReadConcurrency } from "../server/settings.server";
import type { StellarRpc } from "./ledger.server";
import { baseFee } from "./network";

const assetContractDecimals = 7;

const RpcNetwork = Schema.Struct({ passphrase: Schema.String });

const Simulation = Schema.Union([
  Schema.Struct({ error: Schema.String }),
  Schema.Struct({
    results: Schema.NonEmptyArray(Schema.Struct({ xdr: Schema.String })),
  }),
]);

const usdcAssetOf = ({ stellar }: NetworkProfile) =>
  new Asset(baseAsset.code, stellar.usdcIssuer);

const usdcContractOf = (profile: NetworkProfile) =>
  usdcAssetOf(profile).contractId(profile.stellar.passphrase);

const contractHex = (contract: string) =>
  bytesToHex(StrKey.decodeContract(contract));

export const stellarRouteEndpoint = (profile: NetworkProfile) => ({
  domain: profile.yieldRoute.stellar.domain,
  tokenMessenger: contractHex(profile.yieldRoute.stellar.tokenMessengerMinter),
  usdc: contractHex(usdcContractOf(profile)),
});

const addressValue = (address: string) => new Address(address).toScVal();

const evmAddressValue = (address: string) =>
  xdr.ScVal.scvBytes(hexToBytes(address.slice(2).padStart(64, "0")));

const reached = <A>(read: Effect.Effect<A, ChainUnreachable>) =>
  read.pipe(
    Effect.catchDefect((defect) =>
      Schema.isSchemaError(defect)
        ? Effect.fail(new ChainUnreachable({ cause: defect }))
        : Effect.die(defect),
    ),
    Effect.tapError((failure) =>
      Effect.logWarning("Stellar RPC unreachable", failure.cause),
    ),
    Effect.mapError(() => new YieldRouteUnreachable()),
  );

export const verifyStellarRoute = (
  rpc: StellarRpc,
  profile: NetworkProfile,
): Effect.Effect<void, YieldRouteFault> => {
  const { stellar, base } = profile.yieldRoute;
  const usdc = usdcContractOf(profile);
  const source = profile.stellar.usdcIssuer;

  const expectNetwork = reached(rpc.call("getNetwork", {}, RpcNetwork)).pipe(
    Effect.filterOrFail(
      ({ passphrase }) => passphrase === profile.stellar.passphrase,
      () => new YieldRouteMismatched({ check: "stellar_network" }),
    ),
  );

  const contracts = [
    usdc,
    stellar.tokenMessengerMinter,
    stellar.messageTransmitter,
    stellar.forwarder,
  ];

  const expectDeployed = reached(
    rpc.entries(contracts.map((id) => new Contract(id).getFootprint())),
  ).pipe(
    Effect.filterOrFail(
      ({ entries }) => entries?.length === contracts.length,
      () => new YieldRouteIncomplete({ check: "stellar_contracts" }),
    ),
  );

  const expectView = (
    check: YieldRouteCheck,
    contract: string,
    method: string,
    expected: xdr.ScVal,
    ...args: ReadonlyArray<xdr.ScVal>
  ) =>
    Effect.gen(function* () {
      const transaction = new TransactionBuilder(new Account(source, "0"), {
        fee: baseFee,
        networkPassphrase: profile.stellar.passphrase,
      })
        .addOperation(new Contract(contract).call(method, ...args))
        .setTimeout(0)
        .build()
        .toXDR();

      const simulation = yield* reached(
        rpc.call("simulateTransaction", { transaction }, Simulation),
      );

      if ("error" in simulation)
        return yield* Effect.fail(new YieldRouteIncomplete({ check }));

      if (simulation.results[0].xdr !== expected.toXDR("base64"))
        return yield* Effect.fail(new YieldRouteMismatched({ check }));
    });

  const remoteDomain = xdr.ScVal.scvU32(base.domain);

  const expectations = [
    expectView(
      "stellar_usdc",
      usdc,
      "name",
      xdr.ScVal.scvString(usdcAssetOf(profile).toString()),
    ),
    expectView(
      "stellar_usdc",
      usdc,
      "decimals",
      xdr.ScVal.scvU32(assetContractDecimals),
    ),
    expectView(
      "stellar_bridge",
      stellar.messageTransmitter,
      "get_local_domain",
      xdr.ScVal.scvU32(stellar.domain),
    ),
    expectView(
      "stellar_bridge",
      stellar.tokenMessengerMinter,
      "get_local_message_transmitter",
      addressValue(stellar.messageTransmitter),
    ),
    expectView(
      "stellar_bridge",
      stellar.tokenMessengerMinter,
      "get_remote_token_messenger",
      evmAddressValue(base.tokenMessenger),
      remoteDomain,
    ),
    expectView(
      "stellar_bridge",
      stellar.tokenMessengerMinter,
      "get_local_token",
      addressValue(usdc),
      remoteDomain,
      evmAddressValue(base.usdc),
    ),
    expectView(
      "stellar_bridge",
      stellar.forwarder,
      "get_message_transmitter",
      addressValue(stellar.messageTransmitter),
    ),
    expectView(
      "stellar_bridge",
      stellar.forwarder,
      "get_token_messenger_minter",
      addressValue(stellar.tokenMessengerMinter),
    ),
  ];

  return expectNetwork.pipe(
    Effect.andThen(expectDeployed),
    Effect.andThen(
      Effect.all(expectations, {
        concurrency: rpcReadConcurrency,
        discard: true,
      }),
    ),
  );
};
