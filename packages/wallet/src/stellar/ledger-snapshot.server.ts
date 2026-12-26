import { StrKey, xdr } from "@stellar/stellar-sdk";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { AccountAddress } from "../contract";
import { ChainUnreachable } from "../server/chain-errors.server";
import { rpcReadConcurrency } from "../server/settings.server";
import { lockedBalance, parse, reservesOf } from "./ledger-assets.server";
import type { StellarRpc } from "./ledger.server";

const ledgerKeysPerRead = 200;

const LatestLedger = Schema.Struct({ headerXdr: Schema.String });

const ownerOf = ({ accountId }: { readonly accountId: xdr.PublicKey }) =>
  StrKey.encodeEd25519PublicKey(accountId.ed25519.toBytes());

export const ledgerSnapshot = Effect.fn("Stellar.ledgerSnapshot")(function* (
  rpc: StellarRpc,
  keys: ReadonlyArray<xdr.LedgerKey>,
  closedAfter: number,
) {
  const { headerXdr } = yield* rpc.call("getLatestLedger", {}, LatestLedger);
  const header = xdr.LedgerHeader.fromXDR(headerXdr, "base64");
  const closedAt = Number(header.scpValue.closeTime);
  const baseReserve = BigInt(header.baseReserve);

  const reads = yield* Effect.forEach(
    Array.chunksOf(keys, ledgerKeysPerRead),
    rpc.entries,
    { concurrency: rpcReadConcurrency },
  );

  if (
    closedAt <= closedAfter ||
    reads.some(({ latestLedger }) => latestLedger !== header.ledgerSeq)
  )
    return yield* new ChainUnreachable({
      cause: new Error(
        "Stellar RPC did not answer from one sufficiently recent ledger",
      ),
    });

  const entries = parse(reads.flatMap(({ entries = [] }) => entries));

  const accounts = new Map(
    entries.flatMap(({ data, raw }) =>
      data.type === "account"
        ? [[ownerOf(data.value), { account: data.value, raw }] as const]
        : [],
    ),
  );

  const lines = new Map(
    entries.flatMap(({ data, raw }) =>
      data.type === "trustline"
        ? [[ownerOf(data.value), { balance: data.value.balance, raw }] as const]
        : [],
    ),
  );

  const operating = (address: AccountAddress) => {
    const found = accounts.get(address)?.account;

    return found === undefined
      ? Effect.die(new Error(`Operating account ${address} is not open`))
      : Effect.succeed({
          unlocked: found.balance - lockedBalance(found, baseReserve),
          sponsoring: BigInt(reservesOf(found).sponsoring) * baseReserve,
        });
  };

  return {
    ledger: header.ledgerSeq,
    closedAt,
    baseReserve,
    accounts,
    lines,
    operating,
  };
});

export type LedgerSnapshot = Effect.Success<ReturnType<typeof ledgerSnapshot>>;
