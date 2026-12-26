import {
  FeeBumpTransaction,
  Keypair,
  type OperationRecord,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { Database } from "@workspace/db";
import {
  and,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  not,
  or,
  sql,
} from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import * as Array from "effect/Array";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import { AccountAddress, DestinationAddress } from "../contract";
import { network } from "../record-network";
import { inNetwork } from "../server/asset-order-links.server";
import { receivesLink } from "../server/asset-order-sweep.server";
import { ChainUnreachable } from "../server/chain-errors.server";
import { rpcReadConcurrency } from "../server/settings.server";
import { stored } from "../server/store-failure.server";
import { unclaimed } from "../server/open-claimables.server";
import {
  assetOrders,
  deposits,
  paymentRequests,
  transfers,
  usernames,
  wallets,
} from "../server/tables.server";
import type { Transaction } from "../server/transaction.server";
import { baseAccountOf } from "./destination";
import type { StroopsPerOperation } from "./fee-bids.server";
import {
  accountKey,
  lineKey,
  lockedBalance,
  parse,
  reservesOf,
} from "./ledger-assets.server";
import {
  type LedgerEntry,
  type StellarRpc,
  sponsoredBy,
} from "./ledger.server";
import { networkPassphrase, usdc } from "./network";

const ledgerKeysPerRead = 200;

const accountReserves = 2;

const trustlineReserves = 1;

const openingReserves = accountReserves + trustlineReserves;

const largestTransactionOperations = 9;

const unusedAge = Duration.days(90);

const chargedOperations = largestTransactionOperations + 1;

interface OperatorSettings {
  readonly reserveSponsor: AccountAddress;
  readonly feePayer: AccountAddress;
  readonly feeCeiling: StroopsPerOperation;
}

const decodeAddress = Schema.decodeSync(AccountAddress);

const ownerOf = ({ accountId }: { readonly accountId: xdr.PublicKey }) =>
  StrKey.encodeEd25519PublicKey(accountId.ed25519.toBytes());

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
    expiresAt: Number(inner.timeBounds?.maxTime),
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

const receivingAddress = sql<string>`coalesce(${assetOrders.wallet}, ${assetOrders.order}::jsonb -> 'action' ->> 'destination')`;

const accountsOf = (rows: ReadonlyArray<{ readonly address: string }>) =>
  new Set(
    rows.map(({ address }) =>
      baseAccountOf(Schema.decodeSync(DestinationAddress)(address)),
    ),
  );

const walletsThatHeldFunds = (tx: Transaction) =>
  union(
    tx
      .select({ address: deposits.wallet })
      .from(deposits)
      .where(eq(deposits.network, network)),
    tx
      .select({ address: transfers.sender })
      .from(transfers)
      .where(
        and(eq(transfers.network, network), eq(transfers.status, "settled")),
      ),
    tx
      .select({ address: transfers.destination })
      .from(transfers)
      .where(
        and(
          eq(transfers.network, network),
          eq(transfers.status, "settled"),
          isNull(transfers.balanceId),
        ),
      ),
    tx
      .select({ address: receivingAddress.as("address") })
      .from(assetOrders)
      .where(
        and(
          inNetwork,
          eq(assetOrders.status, "settled"),
          isNotNull(assetOrders.balanceId),
        ),
      ),
  );

const walletsWithActivityOrObligations = (tx: Transaction) =>
  union(
    tx
      .select({ address: transfers.sender })
      .from(transfers)
      .where(and(eq(transfers.network, network), isNotNull(transfers.hash))),
    tx
      .select({ address: transfers.destination })
      .from(transfers)
      .where(
        or(
          and(
            eq(transfers.network, network),
            eq(transfers.status, "authorized"),
          ),
          and(unclaimed, eq(transfers.status, "settled")),
        ),
      ),
    tx
      .select({ address: usernames.address })
      .from(paymentRequests)
      .innerJoin(usernames, eq(usernames.username, paymentRequests.requester))
      .where(eq(paymentRequests.network, network)),
    tx
      .select({ address: receivingAddress.as("address") })
      .from(assetOrders)
      .where(
        and(
          inNetwork,
          or(
            eq(assetOrders.status, "authorized"),
            and(
              isNotNull(assetOrders.wallet),
              isNotNull(assetOrders.hash),
              not(assetOrders.openedWallet),
            ),
          ),
        ),
      ),
  );

const operatorRecords = Effect.fn("CapacityReport.records")(function* (
  startedAt: Date,
) {
  const db = yield* Database;

  return yield* db.transaction(
    (tx) =>
      Effect.gen(function* () {
        const opened = yield* tx
          .select({
            address: wallets.address,
            openedAt: wallets.openedAt,
            signUpRoute: usernames.signUpRoute,
          })
          .from(wallets)
          .leftJoin(usernames, eq(usernames.address, wallets.address))
          .where(eq(wallets.network, network));

        const heldFunds = yield* walletsThatHeldFunds(tx);
        const inUse = yield* walletsWithActivityOrObligations(tx);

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
              gt(wallets.attemptExpiresAt, startedAt),
            ),
          );

        const payments = yield* tx
          .select({ envelope: transfers.envelope })
          .from(transfers)
          .where(
            and(
              eq(transfers.network, network),
              isNotNull(transfers.hash),
              gt(transfers.expiresAt, startedAt),
            ),
          );

        const orders = yield* tx
          .select({ envelope: assetOrders.envelope })
          .from(assetOrders)
          .where(
            and(
              inNetwork,
              isNotNull(assetOrders.hash),
              gt(assetOrders.expiresAt, startedAt),
            ),
          );

        const cleanups = yield* tx
          .select({ envelope: assetOrders.linkCleanupEnvelope })
          .from(assetOrders)
          .where(
            and(inNetwork, gt(assetOrders.linkCleanupExpiresAt, startedAt)),
          );

        return {
          wallets: opened.map((wallet) => ({
            ...wallet,
            address: decodeAddress(wallet.address),
          })),
          heldFunds: accountsOf(heldFunds),
          inUse: accountsOf(inUse),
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

const ledgerSnapshot = (
  rpc: StellarRpc,
  keys: ReadonlyArray<xdr.LedgerKey>,
  recordsReadAt: number,
) =>
  Effect.gen(function* () {
    const { headerXdr } = yield* rpc.call("getLatestLedger", {}, LatestLedger);
    const header = xdr.LedgerHeader.fromXDR(headerXdr, "base64");
    const closedAt = Number(header.scpValue.closeTime);

    const reads = yield* Effect.forEach(
      Array.chunksOf(keys, ledgerKeysPerRead),
      rpc.entries,
      { concurrency: rpcReadConcurrency },
    );

    if (
      closedAt <= recordsReadAt ||
      reads.some(({ latestLedger }) => latestLedger !== header.ledgerSeq)
    )
      return yield* new ChainUnreachable({
        cause: new Error(
          "Stellar RPC did not answer from one ledger closed after the records were read",
        ),
      });

    return {
      ledger: header.ledgerSeq,
      closedAt,
      baseReserve: BigInt(header.baseReserve),
      entries: parse(reads.flatMap(({ entries = [] }) => entries)),
    };
  }).pipe(Effect.retry({ times: 20, schedule: Schedule.spaced("1 second") }));

const sum = (values: ReadonlyArray<number>) =>
  values.reduce((total, value) => total + value, 0);

export const capacityReport = Effect.fn("CapacityReport.read")(function* (
  rpc: StellarRpc,
  { reserveSponsor, feePayer, feeCeiling }: OperatorSettings,
) {
  const records = yield* stored(
    operatorRecords(new Date(yield* Clock.currentTimeMillis)),
  );

  const recordsReadAt = Math.floor((yield* Clock.currentTimeMillis) / 1000);
  const commitments = records.envelopes.map(commitmentOf);

  const { ledger, closedAt, baseReserve, entries } = yield* ledgerSnapshot(
    rpc,
    [
      ...[
        reserveSponsor,
        feePayer,
        ...commitments.map(({ source }) => source),
        ...records.wallets.map(({ address }) => address),
        ...records.receivedLinks,
      ].map(accountKey),
      ...records.wallets.map(({ address }) => lineKey(address, usdc)),
    ],
    recordsReadAt,
  );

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

    return (
      source !== undefined &&
      source.seqNum < commitment.sequence &&
      closedAt <= commitment.expiresAt
    );
  });

  const authorized =
    BigInt(sum(absent.map(({ reserves }) => reserves))) * baseReserve;

  const authorizedFees = absent.reduce((total, { fee }) => total + fee, 0n);

  const sponsoredHere = (entry: { readonly raw: LedgerEntry } | undefined) =>
    entry !== undefined && sponsoredBy(entry.raw, reserveSponsor);

  const unusedSince = closedAt * 1000 - Duration.toMillis(unusedAge);

  const useOf = ({
    address,
    openedAt,
    signUpRoute,
  }: (typeof records.wallets)[number]) => {
    const wallet = accounts.get(address);
    const line = lines.get(address);

    if (openedAt !== null && openedAt.getTime() > unusedSince) return "recent";

    if (
      records.heldFunds.has(address) ||
      (wallet && wallet.account.balance > 0n) ||
      (line && line.balance > 0n)
    )
      return "previouslyFunded";

    if (records.inUse.has(address)) return "inUse";

    const untouched =
      wallet !== undefined &&
      line !== undefined &&
      [wallet.raw, line.raw].every(
        ({ lastModifiedLedgerSeq = 0 }) =>
          BigInt(lastModifiedLedgerSeq) << 32n === wallet.account.seqNum,
      );

    return openedAt !== null && signUpRoute !== null && untouched
      ? signUpRoute
      : "uncertain";
  };

  const committedWallets = records.wallets.map((wallet) => ({
    use: useOf(wallet),
    reserves:
      (sponsoredHere(accounts.get(wallet.address)) ? accountReserves : 0) +
      (sponsoredHere(lines.get(wallet.address)) ? trustlineReserves : 0),
  }));

  const committed = (use: ReturnType<typeof useOf>) => {
    const matching = committedWallets.filter(
      (wallet) => wallet.use === use && wallet.reserves > 0,
    );

    return {
      accounts: matching.length,
      reserves:
        BigInt(sum(matching.map(({ reserves }) => reserves))) * baseReserve,
    };
  };

  const sponsorKey = xdr.SignerKey.signerKeyTypeEd25519(
    Keypair.fromPublicKey(reserveSponsor).rawPublicKey(),
  );

  const receivedLinks = Array.dedupe(records.receivedLinks).flatMap(
    (address) => {
      const link = accounts.get(address)?.account;

      return link && link.signers.length > 0 ? [link] : [];
    },
  );

  const obligations = (trustingSponsor: boolean) => {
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
    permanentWalletReserves:
      BigInt(sum(committedWallets.map(({ reserves }) => reserves))) *
      baseReserve,
    unusedWallets: {
      ordinary: committed("ordinary"),
      paymentLink: committed("paymentLink"),
    },
    previouslyFundedWallets: committed("previouslyFunded"),
    uncertainWallets: committed("uncertain"),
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
  };
});
