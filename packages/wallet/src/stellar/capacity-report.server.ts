import {
  FeeBumpTransaction,
  Keypair,
  type OperationRecord,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Database } from "@workspace/db";
import { and, eq, gte, inArray, isNotNull, isNull } from "drizzle-orm";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { AccountAddress } from "../contract";
import { network } from "../record-network";
import { inNetwork } from "../server/asset-order-links.server";
import { receivesLink } from "../server/asset-order-sweep.server";
import { ChainUnreachable } from "../server/chain-errors.server";
import { rpcReadConcurrency } from "../server/settings.server";
import { stored } from "../server/store-failure.server";
import { assetOrders, transfers, wallets } from "../server/tables.server";
import type { StroopsPerOperation } from "./fee-bids.server";
import {
  accountKey,
  lineKey,
  lockedBalance,
  parse,
  reservesOf,
} from "./ledger-assets.server";
import { type StellarRpc, sponsoredBy } from "./ledger.server";
import { networkPassphrase, usdc } from "./network";

const ledgerKeysPerRead = 200;

const accountReserves = 2;

const trustlineReserves = 1;

const openingReserves = accountReserves + trustlineReserves;

const largestTransactionOperations = 9;

const chargedOperations = largestTransactionOperations + 1;

export interface OperatorSettings {
  readonly reserveSponsor: AccountAddress;
  readonly feePayer: AccountAddress;
  readonly feeCeiling: StroopsPerOperation;
}

export interface CleanupObligations {
  readonly accounts: number;
  readonly reserves: bigint;
}

export interface CapacityReport {
  readonly ledger: number;
  readonly baseReserve: bigint;
  readonly available: {
    readonly reserveSponsor: bigint;
    readonly feePayer: bigint;
  };
  readonly outstandingSponsorship: {
    readonly onLedger: bigint;
    readonly authorized: bigint;
  };
  readonly permanentWalletReserves: bigint;
  readonly remainingOpenings: bigint;
  readonly feeRunway: {
    readonly transactions: bigint;
    readonly operationsPerTransaction: number;
    readonly stroopsPerOperation: bigint;
  };
  readonly pendingCleanups: {
    readonly legacy: CleanupObligations;
    readonly dedicated: CleanupObligations;
  };
}

const decodeAddress = Schema.decodeSync(AccountAddress);

const reserveChange = (operation: OperationRecord): number => {
  switch (operation.type) {
    case "createAccount":
      return accountReserves;
    case "changeTrust":
      return Number(operation.limit) === 0
        ? -trustlineReserves
        : trustlineReserves;
    case "createClaimableBalance":
      return operation.claimants.length;
    case "setOptions":
      return operation.signer ? 1 : 0;
    default:
      return 0;
  }
};

const commitmentOf = (envelope: string) => {
  const signed = TransactionBuilder.fromXDR(envelope, networkPassphrase);

  const inner =
    signed instanceof FeeBumpTransaction ? signed.innerTransaction : signed;

  return {
    source: decodeAddress(inner.source),
    sequence: BigInt(inner.sequence),
    fee: BigInt(signed.fee),
    reserves: Math.max(
      ...Array.scan(
        inner.operations,
        0,
        (held, operation) => held + reserveChange(operation),
      ),
    ),
  };
};

const ReceivedLink = Schema.fromJsonString(
  Schema.Struct({ action: Schema.Struct({ link: AccountAddress }) }),
);

const operatorRecords = Effect.fn("CapacityReport.records")(function* (
  closedAt: Date,
) {
  const db = yield* Database;

  return yield* db.transaction(
    (tx) =>
      Effect.gen(function* () {
        const opened = yield* tx
          .select({ address: wallets.address })
          .from(wallets)
          .where(eq(wallets.network, network));

        const receives = yield* tx
          .select({ order: assetOrders.order })
          .from(assetOrders)
          .where(
            and(
              inNetwork,
              receivesLink,
              inArray(assetOrders.status, ["authorized", "settled"]),
              isNull(assetOrders.linkCleanedAt),
            ),
          );

        const openings = yield* tx
          .select({ envelope: wallets.attemptEnvelope })
          .from(wallets)
          .where(
            and(
              eq(wallets.network, network),
              isNotNull(wallets.attemptHash),
              gte(wallets.attemptExpiresAt, closedAt),
            ),
          );

        const payments = yield* tx
          .select({ envelope: transfers.envelope })
          .from(transfers)
          .where(
            and(
              eq(transfers.network, network),
              isNotNull(transfers.hash),
              gte(transfers.expiresAt, closedAt),
            ),
          );

        const orders = yield* tx
          .select({ envelope: assetOrders.envelope })
          .from(assetOrders)
          .where(
            and(
              inNetwork,
              isNotNull(assetOrders.hash),
              gte(assetOrders.expiresAt, closedAt),
            ),
          );

        const cleanups = yield* tx
          .select({ envelope: assetOrders.linkCleanupEnvelope })
          .from(assetOrders)
          .where(
            and(inNetwork, gte(assetOrders.linkCleanupExpiresAt, closedAt)),
          );

        return {
          wallets: opened.map(({ address }) => decodeAddress(address)),
          receivedLinks: receives.map(
            ({ order }) => Schema.decodeSync(ReceivedLink)(order).action.link,
          ),
          envelopes: [...openings, ...payments, ...orders, ...cleanups].flatMap(
            ({ envelope }) => (envelope === null ? [] : [envelope]),
          ),
        };
      }),
    { accessMode: "read only", isolationLevel: "repeatable read" },
  );
});

const LatestLedger = Schema.Struct({ headerXdr: Schema.String });

const latestLedger = (rpc: StellarRpc) =>
  Effect.map(rpc.call("getLatestLedger", {}, LatestLedger), ({ headerXdr }) => {
    const header = xdr.LedgerHeader.fromXDR(headerXdr, "base64");

    return {
      sequence: header.ledgerSeq,
      closedAt: new Date(Number(header.scpValue.closeTime) * 1000),
      baseReserve: BigInt(header.baseReserve),
    };
  });

const ledgerSnapshot = (
  rpc: StellarRpc,
  keys: ReadonlyArray<xdr.LedgerKey>,
  oldestLedger: number,
) =>
  Effect.gen(function* () {
    const reads = yield* Effect.forEach(
      Array.chunksOf(keys, ledgerKeysPerRead),
      rpc.entries,
      { concurrency: rpcReadConcurrency },
    );

    const ledger = reads[0]?.latestLedger ?? 0;

    if (
      ledger < oldestLedger ||
      reads.some((read) => read.latestLedger !== ledger)
    )
      return yield* new ChainUnreachable({
        cause: new Error("Stellar RPC did not answer from one current ledger"),
      });

    return {
      ledger,
      entries: parse(reads.flatMap(({ entries = [] }) => entries)),
    };
  }).pipe(Effect.retry({ times: 5, schedule: Schedule.spaced("1 second") }));

const sum = (values: ReadonlyArray<number>) =>
  values.reduce((total, value) => total + value, 0);

export const capacityReport = Effect.fn("CapacityReport.read")(function* (
  rpc: StellarRpc,
  { reserveSponsor, feePayer, feeCeiling }: OperatorSettings,
) {
  const { sequence, closedAt, baseReserve } = yield* latestLedger(rpc);
  const records = yield* stored(operatorRecords(closedAt));
  const commitments = records.envelopes.map(commitmentOf);

  const { ledger, entries } = yield* ledgerSnapshot(
    rpc,
    [
      ...[
        reserveSponsor,
        feePayer,
        ...commitments.map(({ source }) => source),
        ...records.wallets,
        ...records.receivedLinks,
      ].map(accountKey),
      ...records.wallets.map((address) => lineKey(address, usdc)),
    ],
    sequence,
  );

  const accounts = new Map(
    entries.flatMap(({ data, raw }) =>
      data.type === "account"
        ? [
            [
              StrKey.encodeEd25519PublicKey(
                data.value.accountId.ed25519.toBytes(),
              ),
              { account: data.value, raw },
            ] as const,
          ]
        : [],
    ),
  );

  const operating = (address: AccountAddress) =>
    Option.match(Option.fromUndefinedOr(accounts.get(address)), {
      onNone: () =>
        Effect.die(new Error(`Operating account ${address} is not open`)),
      onSome: ({ account }) =>
        Effect.succeed({
          unlocked: account.balance - lockedBalance(account, baseReserve),
          sponsoring: BigInt(reservesOf(account).sponsoring) * baseReserve,
        }),
    });

  const sponsor = yield* operating(reserveSponsor);
  const payer = yield* operating(feePayer);

  const absent = commitments.filter((commitment) => {
    const source = accounts.get(commitment.source)?.account;

    return source !== undefined && source.seqNum < commitment.sequence;
  });

  const authorized =
    BigInt(sum(absent.map(({ reserves }) => reserves))) * baseReserve;

  const authorizedFees = absent.reduce((total, { fee }) => total + fee, 0n);

  const walletReserves = sum([
    ...records.wallets.map((address) => {
      const wallet = accounts.get(address);

      return wallet && sponsoredBy(wallet.raw, reserveSponsor)
        ? accountReserves
        : 0;
    }),
    ...entries.map(({ data, raw }) =>
      data.type === "trustline" && sponsoredBy(raw, reserveSponsor)
        ? trustlineReserves
        : 0,
    ),
  ]);

  const sponsorKey = xdr.SignerKey.signerKeyTypeEd25519(
    Keypair.fromPublicKey(reserveSponsor).rawPublicKey(),
  );

  const receivedLinks = Array.dedupe(records.receivedLinks).flatMap(
    (address) => {
      const link = accounts.get(address)?.account;

      return link && link.signers.length > 0 ? [link] : [];
    },
  );

  const obligations = (trustingSponsor: boolean): CleanupObligations => {
    const links = receivedLinks.filter(
      ({ signers }) =>
        signers.some(({ key }) => key.equals(sponsorKey)) === trustingSponsor,
    );

    return {
      accounts: links.length,
      reserves:
        BigInt(sum(links.map((link) => reservesOf(link).sponsored))) *
        baseReserve,
    };
  };

  const available = {
    reserveSponsor: sponsor.unlocked - authorized,
    feePayer: payer.unlocked - authorizedFees,
  };

  const howMany = (stroops: bigint, each: bigint) =>
    stroops > 0n ? stroops / each : 0n;

  return {
    ledger,
    baseReserve,
    available,
    outstandingSponsorship: { onLedger: sponsor.sponsoring, authorized },
    permanentWalletReserves: BigInt(walletReserves) * baseReserve,
    remainingOpenings: howMany(
      available.reserveSponsor,
      BigInt(openingReserves) * baseReserve,
    ),
    feeRunway: {
      transactions: howMany(
        available.feePayer,
        BigInt(chargedOperations) * feeCeiling,
      ),
      operationsPerTransaction: chargedOperations,
      stroopsPerOperation: feeCeiling,
    },
    pendingCleanups: {
      legacy: obligations(true),
      dedicated: obligations(false),
    },
  } satisfies CapacityReport;
});
