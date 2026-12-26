import { expect, layer } from "@effect/vitest";
import { Account, Keypair, xdr } from "@stellar/stellar-sdk";
import { Database } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import {
  type AccountAddress,
  AssetOrder,
  OpeningDraft,
  ReceiveLink,
  SigningRequest,
} from "../src/contract";
import { LinkCleanup } from "../src/server/chain-links.server";
import { defaultRpcTimeout } from "../src/server/settings.server";
import { transfers } from "../src/server/tables.server";
import { Wallet } from "../src/server/Wallet.server";
import { capacityReport } from "../src/stellar/capacity-report.server";
import { channelKeypair } from "../src/stellar/channel-pool.server";
import { draftOpening } from "../src/stellar/envelopes";
import { sealFeeBump } from "../src/stellar/fee-bump.server";
import { StroopsPerOperation } from "../src/stellar/fee-bids.server";
import { accountKey, lineKey } from "../src/stellar/ledger-assets.server";
import { stellarRpc } from "../src/stellar/ledger.server";
import { draftLinkCleanup } from "../src/stellar/link-receive";
import { usdc } from "../src/stellar/network";
import {
  accountEntryXdr,
  httpClientAnswering,
  jsonResponse,
  requestedLedgerKeys,
  rpcMethod,
  rpcOk,
  testRpcUrl,
} from "./rpc-answering";
import {
  accountState,
  addressOf,
  approve,
  approveOpening,
  assetOrderId,
  authorizeTransfer,
  channel,
  claimFor,
  fundLink,
  fundedWallet,
  opening,
  receiveInto,
  reserveSponsor,
  selfOrder,
  send,
  useDisposableDatabase,
  walletTestLayer,
  walletWithChain,
  world,
} from "./stellar-harness";
import {
  channelRoot,
  cleanupKeys,
  feePayer,
  rotatedSigners,
} from "./stellar-settings";
import { assertTagged } from "./tagged";

useDisposableDatabase();

const stroops = Schema.decodeSync(StroopsPerOperation);

const testnetHeader = xdr.LedgerHeader.fromXDR(
  "AAAAHiA/s6h0g+Fw5z8Z5lf4SWJ3AECjcJymXC2kdA1brCX15OsCmdB7ZihFOyImT0Spc+iqOFp13fACY5S3ylUvGOUAAAAAay9M3AAAAAAAAAADAAABorDEO54AAAAA1XJp2WJQ90ltB5vi6DUSNu//6NOcLga/q7FCHxf8ZxwAAABAWMXn59UflGNeJaxQeXhLSXkhsdZiCarwB/8OSQ6ExveOb1IU1xEqOnS611ZaNqxrOpOVbMZofnxFRo41t3ukAse4sZqGgbIAKmEp0BMuRH8yL8jwzmxWQbwhGlTQ5kX05aVVl/bn9db0ho2KCXLjGlCtx8WGcs+LzuDYlJb8RQYAYmIwDeC2s6dkAAAAAHSHO76bzwAAAAAAAAAAABZMQQAAAGQATEtAAAAAyKPC6xbT2WAVF/QOKtSzMveoxHNvts4s7dgorodnYdsbTkGfF3Gjh70+rXn0J67w+6bDC50Rn4rDzRjWPdUx9uMb/S4Ol5iUjZkLLzDbNJt2ZEvTRY4q1wKSSGRm3LkiudagLr30gwHyZqrZeJzjR4hxJnYj1fqpC48clitFun9VAAAAAA==",
  "base64",
);

const headerClosedAt = (ledger: number, closedAt: number) =>
  new xdr.LedgerHeader({
    ...testnetHeader,
    ledgerSeq: ledger,
    baseReserve: 10_000_000,
    scpValue: new xdr.StellarValue({
      ...testnetHeader.scpValue,
      closeTime: BigInt(Math.floor(closedAt / 1000)),
    }),
  }).toXDR("base64");

interface LedgerAccountEntry {
  readonly sequence?: bigint;
  readonly balance?: bigint;
  readonly subentries?: number;
  readonly sponsored?: number;
  readonly sponsoring?: number;
  readonly selling?: bigint;
  readonly signers?: ReadonlyArray<AccountAddress>;
}

const accountOnLedger = (
  address: AccountAddress,
  {
    sequence = 1000n,
    balance = 0n,
    subentries = 0,
    sponsored = 0,
    sponsoring = 0,
    selling = 0n,
    signers = [],
  }: LedgerAccountEntry,
) => ({
  key: accountKey(address).toXdr("base64"),
  xdr: accountEntryXdr(Keypair.fromPublicKey(address), sequence, subentries, {
    balance,
    signers: signers.map(
      (signer) =>
        new xdr.Signer({
          key: xdr.SignerKey.signerKeyTypeEd25519(
            Keypair.fromPublicKey(signer).rawPublicKey(),
          ),
          weight: 1,
        }),
    ),
    ext: xdr.AccountEntryExt.v1(
      new xdr.AccountEntryExtensionV1({
        liabilities: new xdr.Liabilities({ buying: 0n, selling }),
        ext: xdr.AccountEntryExtensionV1Ext.v2(
          new xdr.AccountEntryExtensionV2({
            numSponsored: sponsored,
            numSponsoring: sponsoring,
            signerSponsoringIDs: [],
            ext: xdr.AccountEntryExtensionV2Ext.v0(),
          }),
        ),
      }),
    ),
  }),
});

const sponsoredByOrchid = xdr.LedgerEntryExt.v1(
  new xdr.LedgerEntryExtensionV1({
    sponsoringId: Keypair.fromPublicKey(reserveSponsor).xdrPublicKey(),
    ext: xdr.LedgerEntryExtensionV1Ext.v0(),
  }),
).toXDR("base64");

const openedWallet = (address: AccountAddress, sequence = 1000n) =>
  [
    accountOnLedger(address, { sequence, subentries: 1, sponsored: 3 }),
    {
      key: lineKey(address, usdc).toXdr("base64"),
      xdr: xdr.LedgerEntryData.trustline(
        new xdr.TrustLineEntry({
          accountId: Keypair.fromPublicKey(address).xdrPublicKey(),
          asset: usdc.toTrustLineXdrObject(),
          balance: 0n,
          limit: 1_000n,
          flags: 1,
          ext: xdr.TrustLineEntryExt.v0(),
        }),
      ).toXDR("base64"),
    },
  ].map((entry) => ({ ...entry, extXdr: sponsoredByOrchid }));

interface UnusableRead {
  readonly header: number;
  readonly entries: number;
  readonly closesIn: number;
}

const closedBeforeTheRecords = { header: 199, entries: 199, closesIn: -5_000 };

const advancedMidRead = { header: 200, entries: 201, closesIn: 1_000 };

const reportFrom = (
  entries: ReadonlyArray<{ readonly key: string; readonly xdr: string }>,
  {
    closedAt,
    unusableReads = [],
  }: {
    readonly closedAt?: number;
    readonly unusableReads?: ReadonlyArray<UnusableRead>;
  } = {},
) => {
  let attempt = -1;

  return Effect.gen(function* () {
    const rpc = stellarRpc(
      yield* HttpClient.HttpClient,
      testRpcUrl,
      defaultRpcTimeout,
    );

    return yield* capacityReport(rpc, {
      reserveSponsor,
      feePayer,
      feeCeiling: stroops("10000"),
    });
  }).pipe(
    Effect.provide(
      httpClientAnswering((request) =>
        Effect.sync(() => {
          if (rpcMethod(request) === "getLatestLedger") attempt += 1;

          const unusable = unusableReads[attempt];

          if (rpcMethod(request) === "getLatestLedger")
            return jsonResponse(
              rpcOk({
                headerXdr: headerClosedAt(
                  unusable?.header ?? 201,
                  unusable
                    ? Date.now() + unusable.closesIn
                    : (closedAt ?? Date.now() + 1_000),
                ),
              }),
            );

          const keys = requestedLedgerKeys(request);

          return jsonResponse(
            rpcOk({
              latestLedger: unusable?.entries ?? 201,
              entries: unusable
                ? []
                : entries.filter(({ key }) => keys.includes(key)),
            }),
          );
        }),
      ),
    ),
  );
};

const walletTables = Database.use((db) =>
  Effect.map(
    db.execute(
      sql`select (select json_agg(w order by address) from wallets w) as wallets, (select json_agg(t order by id) from transfers t) as transfers, (select json_agg(o order by id) from asset_orders o) as orders`,
    ),
    ({ rows }) => rows,
  ),
);

const openingChannel = addressOf(channelKeypair(channelRoot, 1));

const signingChain = walletWithChain(() => ({
  draftOpening: (address) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const minTime = Math.floor(now / 1000);
      const maxTime = minTime + 120;

      return new OpeningDraft({
        request: new SigningRequest({
          envelope: draftOpening({
            channel: new Account(openingChannel, "500"),
            reserveSponsor,
            address,
            createAccount: true,
            minTime,
            maxTime,
          }),
          expiresAt: DateTime.makeUnsafe(maxTime * 1000),
        }),
      });
    }),
  sealLinkCleanup: (link) =>
    Effect.map(DateTime.now, (now) => {
      const expiresAt = DateTime.add(now, { minutes: 2 });

      const merge = draftLinkCleanup(
        new Account(link, "1000"),
        reserveSponsor,
        Math.floor(DateTime.toEpochMillis(expiresAt) / 1000),
      );

      return Option.some(
        new LinkCleanup({
          envelope: sealFeeBump(
            merge,
            { address: feePayer, signer: rotatedSigners.feePayer },
            stroops("1000"),
          ).envelope,
          expiresAt,
        }),
      );
    }),
  submitLinkCleanup: () => Effect.void,
}));

layer(walletTestLayer, { excludeTestServices: true, concurrent: false })(
  (it) => {
    it.effect(
      "counts each authorized commitment once, from its first retry until the ledger holds it or it can no longer settle",
      () =>
        Effect.gen(function* () {
          const wallet = yield* Wallet;
          const maria = yield* fundLink("maria");
          const pedro = yield* fundLink("pedro");
          const lucia = yield* fundLink("lucia");
          const rosa = yield* fundedWallet("rosa");
          const sofia = yield* fundedWallet("sofia");

          yield* receiveInto(wallet, rosa, maria);
          yield* receiveInto(wallet, rosa, pedro);

          world.accounts.set(channel, accountState({ sequence: "1001" }));

          const ana = Keypair.random();
          const openingDraft = yield* opening(claimFor(ana, "ana"));

          assertTagged(openingDraft, "OpeningDraft");
          world.failSubmit = true;

          const openingAna = opening(
            claimFor(ana, "ana"),
            approveOpening(ana, openingDraft),
          );

          const receiving = new AssetOrder({
            id: assetOrderId(),
            wallet: addressOf(rosa),
            action: ReceiveLink.make({
              link: addressOf(lucia.link),
              unclaimedFunds: lucia.unclaimedFunds,
            }),
          });

          const receiveDraft = yield* wallet.manage(receiving, Option.none());

          assertTagged(receiveDraft, "AssetDraft");

          const receivingLink = wallet.manage(
            receiving,
            approve(receiveDraft.request, lucia.link),
          );

          for (const _ of ["first submission", "retry"]) {
            assertTagged(yield* openingAna, "OpeningPending");
            assertTagged(yield* receivingLink, "AssetPending");
          }

          const payment = selfOrder(sofia);

          const { authorized } = yield* authorizeTransfer(sofia, payment, {
            failSubmit: true,
          });

          assertTagged(yield* send(payment), "Pending");

          const firstExpiry = yield* Database.use((db) =>
            db
              .select({ expiresAt: transfers.expiresAt })
              .from(transfers)
              .where(eq(transfers.id, lucia.transferId)),
          ).pipe(Effect.map((rows) => rows[0]?.expiresAt.getTime()));

          const stored = yield* walletTables;

          const unsettledLedger = [
            accountOnLedger(reserveSponsor, {
              balance: 1_000_000_000n,
              subentries: 1,
              sponsored: 2,
              sponsoring: 20,
              selling: 30_000_000n,
            }),
            accountOnLedger(feePayer, { balance: 100_000_000n, subentries: 1 }),
            accountOnLedger(channel, { sequence: 1001n, sponsored: 2 }),
            accountOnLedger(openingChannel, { sequence: 500n, sponsored: 2 }),
            ...openedWallet(maria.sender.address, 1001n),
            ...openedWallet(lucia.sender.address, 1000n),
            ...openedWallet(addressOf(sofia), 1000n),
            accountOnLedger(pedro.sender.address, { sequence: 1001n }),
            accountOnLedger(addressOf(maria.link), {
              sponsored: 4,
              signers: [cleanupKeys.cleanupFallback, cleanupKeys.cleanupSigner],
            }),
            accountOnLedger(addressOf(pedro.link), {
              sponsored: 3,
              signers: [reserveSponsor],
            }),
          ];

          const unsettled = {
            ledger: 201,
            baseReserve: 10_000_000n,
            available: {
              reserveSponsor: 670_000_000n,
              feePayer: 69_975_000n,
            },
            outstandingSponsorship: {
              onLedger: 200_000_000n,
              authorized: 90_000_000n,
            },
            permanentWalletReserves: 90_000_000n,
            remainingOpenings: 22n,
            feeRunway: {
              transactions: 699n,
              operationsPerTransaction: 10,
              stroopsPerOperation: 10_000n,
            },
            pendingCleanups: {
              legacy: { accounts: 1, reserves: 30_000_000n },
              dedicated: { accounts: 1, reserves: 40_000_000n },
            },
          };

          expect(
            yield* reportFrom(unsettledLedger, {
              closedAt: firstExpiry,
              unusableReads: [closedBeforeTheRecords, advancedMidRead],
            }),
          ).toEqual(unsettled);

          expect(
            yield* reportFrom(unsettledLedger, {
              closedAt:
                DateTime.toEpochMillis(authorized.sealed.expiresAt) + 1_000,
            }),
          ).toEqual({
            ...unsettled,
            available: {
              reserveSponsor: 760_000_000n,
              feePayer: 70_000_000n,
            },
            outstandingSponsorship: {
              onLedger: 200_000_000n,
              authorized: 0n,
            },
            remainingOpenings: 25n,
            feeRunway: { ...unsettled.feeRunway, transactions: 700n },
          });

          expect(
            yield* reportFrom([
              accountOnLedger(reserveSponsor, {
                balance: 1_000_000_000n,
                subentries: 1,
                sponsored: 2,
                sponsoring: 23,
                selling: 30_000_000n,
              }),
              accountOnLedger(feePayer, {
                balance: 99_997_700n,
                subentries: 1,
              }),
              accountOnLedger(channel, { sequence: 1002n, sponsored: 2 }),
              accountOnLedger(openingChannel, { sequence: 501n, sponsored: 2 }),
              ...openedWallet(maria.sender.address, 1001n),
              ...openedWallet(lucia.sender.address, 1001n),
              ...openedWallet(addressOf(sofia), 1001n),
              ...openedWallet(addressOf(ana)),
              accountOnLedger(pedro.sender.address, { sequence: 1001n }),
              accountOnLedger(addressOf(pedro.link), {
                sponsored: 3,
                signers: [reserveSponsor],
              }),
              accountOnLedger(addressOf(lucia.link), {
                sponsored: 4,
                signers: [
                  cleanupKeys.cleanupFallback,
                  cleanupKeys.cleanupSigner,
                ],
              }),
            ]),
          ).toEqual({
            ...unsettled,
            available: {
              reserveSponsor: 730_000_000n,
              feePayer: 69_995_700n,
            },
            outstandingSponsorship: {
              onLedger: 230_000_000n,
              authorized: 0n,
            },
            permanentWalletReserves: 120_000_000n,
            remainingOpenings: 24n,
          });

          expect(yield* walletTables).toEqual(stored);
        }).pipe(Effect.provide(signingChain)),
    );

    it.effect("reports an exhausted sponsor without refusing openings", () =>
      Effect.gen(function* () {
        const report = yield* reportFrom([
          accountOnLedger(reserveSponsor, { balance: 10_000_000n }),
          accountOnLedger(feePayer, { balance: 100_000_000n }),
        ]);

        expect([
          report.available.reserveSponsor,
          report.remainingOpenings,
        ]).toEqual([-10_000_000n, 0n]);

        assertTagged(
          yield* opening(claimFor(Keypair.random(), "maria")),
          "OpeningDraft",
        );
      }),
    );
  },
);
