import { expect, layer } from "@effect/vitest";
import { Account, Keypair } from "@stellar/stellar-sdk";
import { Database } from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  type AccountAddress,
  AssetOrder,
  OpeningDraft,
  ReceiveLink,
  SigningRequest,
} from "../src/contract";
import { LinkCleanup } from "../src/server/chain-links.server";
import { sponsorshipCommitments, transfers } from "../src/server/tables.server";
import { Wallet } from "../src/server/Wallet.server";
import { channelKeypair } from "../src/stellar/channel-pool.server";
import { draftOpening } from "../src/stellar/envelopes";
import { sealFeeBump } from "../src/stellar/fee-bump.server";
import { draftLinkCleanup } from "../src/stellar/link-receive";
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
import {
  stroops,
  accountOnLedger,
  openedWallet,
  noWallets,
  oneWallet,
  closedBeforeTheRecords,
  advancedMidRead,
  longBehind,
  reportFrom,
  sponsorshipCapacityFrom,
} from "./capacity-fixtures";

useDisposableDatabase();

const walletTables = Database.use((db) =>
  Effect.map(
    db.execute(
      sql`select (select json_agg(w order by address) from wallets w) as wallets, (select json_agg(u order by address) from usernames u) as usernames, (select json_agg(t order by id) from transfers t) as transfers, (select json_agg(o order by id) from asset_orders o) as orders`,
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

          yield* Database.use((db) =>
            db
              .update(sponsorshipCommitments)
              .set({ releasedAt: null })
              .where(
                eq(
                  sponsorshipCommitments.purpose,
                  `transfer:${lucia.transferId}`,
                ),
              ),
          );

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
            unusedWallets: { ordinary: noWallets, paymentLink: noWallets },
            previouslyFundedWallets: noWallets,
            uncertainWallets: noWallets,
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
              reserveSponsor: 730_000_000n,
              feePayer: 70_000_000n,
            },
            outstandingSponsorship: {
              onLedger: 200_000_000n,
              authorized: 30_000_000n,
            },
            remainingOpenings: 24n,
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
            uncertainWallets: oneWallet,
            remainingOpenings: 24n,
          });

          expect(yield* walletTables).toEqual(stored);
        }).pipe(Effect.provide(signingChain)),
    );

    it.effect(
      "frees a commitment only once one ledger shows it cannot settle later and any wallet it opens is open",
      () =>
        Effect.gen(function* () {
          const closedAt = Math.floor(Date.now() / 1000) * 1000;

          const [settled, waiting, missing, opened, halfOpened] = [
            Keypair.random(),
            Keypair.random(),
            Keypair.random(),
            Keypair.random(),
            Keypair.random(),
          ].map(addressOf);

          const commitment = (
            id: string,
            source: AccountAddress,
            expiresIn: number,
            opens = Option.none<AccountAddress>(),
          ) => ({
            id,
            reserves: 3,
            fee: 1_000n,
            source,
            sequence: 1001n,
            expiresAt: DateTime.makeUnsafe(closedAt + expiresIn),
            opens,
          });

          const capacity = yield* sponsorshipCapacityFrom(
            [
              accountOnLedger(reserveSponsor, {
                balance: 1_000_000_000n,
                sponsoring: 20,
                selling: 30_000_000n,
              }),
              accountOnLedger(feePayer, { balance: 100_000_000n }),
              accountOnLedger(settled, { sequence: 1001n }),
              accountOnLedger(waiting, { sequence: 1000n }),
              ...openedWallet(opened),
              ...openedWallet(halfOpened).slice(0, 1),
            ],
            [
              commitment("used", settled, 60_000),
              commitment("waiting", waiting, 0),
              commitment("expired", waiting, -1_000),
              commitment("source missing", missing, 60_000),
              commitment("opened", settled, 60_000, Option.some(opened)),
              commitment("repairing", waiting, 60_000, Option.some(opened)),
              commitment(
                "opening failed",
                settled,
                -1_000,
                Option.some(missing),
              ),
              commitment(
                "half opened",
                settled,
                -1_000,
                Option.some(halfOpened),
              ),
            ],
            { closedAt, unusableReads: [advancedMidRead, longBehind] },
          );

          expect(capacity).toEqual({
            closedAt: DateTime.makeUnsafe(closedAt),
            baseReserve: 10_000_000n,
            outstanding: 200_000_000n,
            unlocked: 750_000_000n,
            feesUnlocked: 80_000_000n,
            concluded: [
              "used",
              "expired",
              "opened",
              "opening failed",
              "half opened",
            ],
            released: ["used", "expired", "opened"],
          });
        }),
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
