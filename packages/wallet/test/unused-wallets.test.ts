import { expect, layer } from "@effect/vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { Database } from "@workspace/db";
import { sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AddressRecipient, ReceiveLink } from "../src/contract";
import { AssetOrders } from "../src/server/AssetOrders.server";
import { Rejected } from "../src/server/Chain.server";
import { paymentRequests } from "../src/server/tables.server";
import { signingKey } from "./device-fixtures";
import {
  addressOf,
  assetOrder,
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
          yield* AssetOrders.use((orders) => orders.pruneExpiredDrafts);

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
            yield* reportFrom(entries, { closedAt: ninetiethDay - 1_000 }),
          ).toMatchObject({
            permanentWalletReserves: 270_000_000n,
            unusedWallets: { ordinary: noWallets, paymentLink: noWallets },
            previouslyFundedWallets: noWallets,
            uncertainWallets: oneWallet,
          });

          expect(
            yield* reportFrom(entries, { closedAt: ninetiethDay }),
          ).toMatchObject({
            permanentWalletReserves: 270_000_000n,
            unusedWallets: { ordinary: oneWallet, paymentLink: oneWallet },
            previouslyFundedWallets: { accounts: 2, reserves: 60_000_000n },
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
