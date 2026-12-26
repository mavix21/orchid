import { Keypair, xdr } from "@stellar/stellar-sdk";
import type { Database } from "@workspace/db";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import { type AccountAddress } from "../src/contract";
import {
  type UnreleasedCommitment,
  sponsorshipChain,
} from "../src/server/chain-sponsorship.server";
import { defaultRpcTimeout } from "../src/server/settings.server";
import { capacityReport } from "../src/stellar/capacity-report.server";
import { StroopsPerOperation } from "../src/stellar/fee-bids.server";
import { accountKey, lineKey } from "../src/stellar/ledger-assets.server";
import { type StellarRpc, stellarRpc } from "../src/stellar/ledger.server";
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
import { addressOf, reserveSponsor } from "./stellar-harness";
import { feePayer } from "./stellar-settings";

export const stroops = Schema.decodeSync(StroopsPerOperation);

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

export const accountOnLedger = (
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

export const openedWallet = (
  address: AccountAddress,
  sequence = 1000n,
  balance = 0n,
) =>
  [
    accountOnLedger(address, { sequence, subentries: 1, sponsored: 3 }),
    {
      key: lineKey(address, usdc).toXdr("base64"),
      xdr: xdr.LedgerEntryData.trustline(
        new xdr.TrustLineEntry({
          accountId: Keypair.fromPublicKey(address).xdrPublicKey(),
          asset: usdc.toTrustLineXdrObject(),
          balance,
          limit: 1_000n,
          flags: 1,
          ext: xdr.TrustLineEntryExt.v0(),
        }),
      ).toXDR("base64"),
    },
  ].map((entry) => ({ ...entry, extXdr: sponsoredByOrchid }));

const openingLedger = 150;

export const agedWallet = (
  key: Keypair,
  { balance = 0n, lineChangedAt = openingLedger } = {},
) =>
  openedWallet(addressOf(key), BigInt(openingLedger) << 32n, balance).map(
    (entry, index) => ({
      ...entry,
      lastModifiedLedgerSeq: index === 0 ? openingLedger : lineChangedAt,
    }),
  );

export const noWallets = { accounts: 0, reserves: 0n };

export const oneWallet = { accounts: 1, reserves: 30_000_000n };

interface UnusableRead {
  readonly header: number;
  readonly entries: number;
  readonly closesIn: number;
}

export const closedBeforeTheRecords = {
  header: 199,
  entries: 199,
  closesIn: -5_000,
};

export const longBehind = { header: 200, entries: 200, closesIn: -120_000 };

export const advancedMidRead = { header: 200, entries: 201, closesIn: 1_000 };

interface LedgerReads {
  readonly closedAt?: number;
  readonly unusableReads?: ReadonlyArray<UnusableRead>;
}

const fromLedger = <A, E>(
  read: (rpc: StellarRpc) => Effect.Effect<A, E, Database>,
  entries: ReadonlyArray<{ readonly key: string; readonly xdr: string }>,
  { closedAt, unusableReads = [] }: LedgerReads,
) => {
  let attempt = -1;

  return Effect.gen(function* () {
    return yield* read(
      stellarRpc(yield* HttpClient.HttpClient, testRpcUrl, defaultRpcTimeout),
    );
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

export const reportFrom = (
  entries: Parameters<typeof fromLedger>[1],
  reads: LedgerReads = {},
) =>
  fromLedger(
    (rpc) =>
      capacityReport(rpc, {
        reserveSponsor,
        feePayer,
        feeCeiling: stroops("10000"),
      }),
    entries,
    reads,
  );

export const sponsorshipCapacityFrom = (
  entries: Parameters<typeof fromLedger>[1],
  unreleased: ReadonlyArray<UnreleasedCommitment>,
  reads: LedgerReads,
) =>
  fromLedger(
    (rpc) =>
      sponsorshipChain(rpc, reserveSponsor, feePayer).sponsorshipCapacity(
        unreleased,
      ),
    entries,
    reads,
  );
