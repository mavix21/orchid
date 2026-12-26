import { expect, layer } from "@effect/vitest";
import { Account, Keypair, MuxedAccount } from "@stellar/stellar-sdk";
import { Database } from "@workspace/db";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  AddressRecipient,
  DestinationAddress,
  ExternalLinkOrder,
  ReceiveLink,
} from "../src/contract";
import { AssetOrders } from "../src/server/AssetOrders.server";
import { Rejected } from "../src/server/Chain.server";
import { paymentRequests } from "../src/server/tables.server";
import { signingKey } from "./device-fixtures";
import {
  accountState,
  addressOf,
  approve,
  assetOrder,
  assetOrderId,
  authorizeTransfer,
  claimFor,
  create,
  fundHolder,
  fundLink,
  fundedWallet,
  opening,
  orderFor,
  payUsername,
  payWithoutTrustline,
  reserveSponsor,
  selfOrder,
  send,
  settleSubmitted,
  useDisposableDatabase,
  walletTestLayer,
  world,
} from "./stellar-harness";
import { feePayer } from "./stellar-settings";
import { assertTagged } from "./tagged";
import {
  accountOnLedger,
  agedWallet,
  noWallets,
  oneWallet,
  reportFrom,
} from "./capacity-fixtures";

useDisposableDatabase();

layer(walletTestLayer, { excludeTestServices: true, concurrent: false })(
  (it) => {
    it.effect(
      "counts a wallet as unused from its 90th day only while nothing shows it was funded, used or owed, and it still receives",
      () =>
        Effect.gen(function* () {
          const { wallet, sender, link, unclaimedFunds } =
            yield* fundLink("maria");

          const maria = signingKey(sender.phrase);
          const unused = Keypair.random();
          const linkSignUp = Keypair.random();
          const emptied = Keypair.random();
          const owed = Keypair.random();
          const refused = Keypair.random();
          const requesting = Keypair.random();
          const holding = Keypair.random();
          const unexplained = Keypair.random();
          const reopened = Keypair.random();
          const claimedInto = Keypair.random();

          const claim = claimFor(linkSignUp, "link_sign_up");

          assertTagged(yield* opening(claim), "OpeningDraft");
          assertTagged(
            yield* wallet.manage(
              assetOrder(
                linkSignUp,
                ReceiveLink.make({ link: addressOf(link), unclaimedFunds }),
              ),
              Option.none(),
            ),
            "AssetDraft",
          );

          yield* create(linkSignUp, "link_sign_up");
          yield* create(unused, "unused");
          yield* create(emptied, "emptied");
          yield* create(owed, "owed");
          yield* create(refused, "refused");
          yield* create(requesting, "requesting");
          yield* create(holding, "holding");
          yield* create(unexplained, "unexplained");
          yield* create(reopened, "reopened");
          yield* create(claimedInto, "claimed_into");

          world.accounts.delete(addressOf(reopened));
          assertTagged(
            yield* opening(claimFor(reopened, "reopened")),
            "OpeningPending",
          );
          yield* create(reopened, "reopened");

          yield* payUsername(maria, "emptied");
          yield* payWithoutTrustline(yield* fundedWallet("pedro"), "owed");

          fundHolder(refused);

          const payment = selfOrder(refused);

          const { authorized } = yield* authorizeTransfer(refused, payment, {
            failSubmit: true,
          });

          world.evidence.set(
            authorized.sealed.hash,
            new Rejected({ code: "txFailed" }),
          );
          assertTagged(yield* send(payment), "Failed");

          yield* Database.use((db) =>
            db.insert(paymentRequests).values({
              id: "request",
              requester: "requesting",
              network: "testnet",
              assetId: "unread",
              assetCode: "USDC",
              amount: 1n,
              status: "open",
            }),
          );

          const ninetiethDay = Math.ceil(Date.now() / 1000) * 1000 + 60_000;

          yield* Database.use((db) =>
            Effect.all([
              db.execute(
                sql`update asset_orders set "expiresAt" = now() - interval '1 hour' where status = 'proposed'`,
              ),
              db.execute(
                sql`update wallets set "openedAt" = ${new Date(ninetiethDay).toISOString()}::timestamptz - interval '2160 hours' where "openedAt" is not null`,
              ),
            ]),
          );
          yield* Database.use((db) =>
            db.execute(
              sql`update wallets set "openedAt" = "openedAt" - interval '1 second' where address = ${addressOf(linkSignUp)}`,
            ),
          );
          yield* AssetOrders.use((orders) => orders.pruneExpiredDrafts);

          world.accounts.set(addressOf(link), accountState());

          const externalClaim = new ExternalLinkOrder({
            id: assetOrderId(),
            link: addressOf(link),
            unclaimedFunds,
            destination: Schema.decodeSync(DestinationAddress)(
              new MuxedAccount(
                new Account(addressOf(claimedInto), "0"),
                "42",
              ).accountId(),
            ),
          });

          const claimDraft = yield* wallet.claimPaymentLink(
            externalClaim,
            Option.none(),
          );

          assertTagged(claimDraft, "ExternalLinkDraft");
          assertTagged(
            yield* wallet.claimPaymentLink(
              externalClaim,
              approve(claimDraft.request, link),
            ),
            "ExternalLinkPending",
          );

          const entries = [
            accountOnLedger(reserveSponsor, { balance: 1_000_000_000n }),
            accountOnLedger(feePayer, { balance: 100_000_000n }),
            ...agedWallet(unused),
            ...agedWallet(linkSignUp),
            ...agedWallet(emptied, { lineChangedAt: 160 }),
            ...agedWallet(owed),
            ...agedWallet(refused),
            ...agedWallet(requesting),
            ...agedWallet(holding, { balance: 5n, lineChangedAt: 160 }),
            ...agedWallet(unexplained, { lineChangedAt: 160 }),
            ...agedWallet(reopened),
          ];

          expect(
            yield* reportFrom([...entries, ...agedWallet(claimedInto)], {
              closedAt: ninetiethDay - 1_000,
            }),
          ).toMatchObject({
            permanentWalletReserves: 300_000_000n,
            unusedWallets: { ordinary: noWallets, paymentLink: oneWallet },
            previouslyFundedWallets: noWallets,
            uncertainWallets: oneWallet,
          });

          expect(
            yield* reportFrom([...entries, ...agedWallet(claimedInto)], {
              closedAt: ninetiethDay,
            }),
          ).toMatchObject({
            permanentWalletReserves: 300_000_000n,
            unusedWallets: { ordinary: oneWallet, paymentLink: oneWallet },
            previouslyFundedWallets: { accounts: 2, reserves: 60_000_000n },
            uncertainWallets: { accounts: 2, reserves: 60_000_000n },
          });

          yield* settleSubmitted(unclaimedFunds);
          world.accounts.delete(addressOf(link));
          assertTagged(
            yield* wallet.claimPaymentLink(externalClaim, Option.none()),
            "ExternalLinkSettled",
          );

          expect(
            yield* reportFrom(
              [...entries, ...agedWallet(claimedInto, { lineChangedAt: 160 })],
              { closedAt: ninetiethDay },
            ),
          ).toMatchObject({
            previouslyFundedWallets: { accounts: 3, reserves: 90_000_000n },
            uncertainWallets: { accounts: 2, reserves: 60_000_000n },
          });

          yield* payUsername(maria, "unused");
          yield* payUsername(
            maria,
            "unused",
            orderFor(
              maria,
              AddressRecipient.make({ value: addressOf(unused) }),
            ),
          );
        }),
    );
  },
);
