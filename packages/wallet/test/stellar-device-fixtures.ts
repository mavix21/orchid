import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { base58 } from "@scure/base";
import {
  Account,
  Keypair,
  MuxedAccount,
  Operation,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import * as Schema from "effect/Schema";
import {
  type AccountAddress,
  type Asset,
  DestinationAddress,
  type PaymentMemo,
  type PositiveAmount,
  Profile,
  UnsignedEnvelope,
  Username,
  baseAsset,
} from "../src/contract";
import { type LinkCode, generateLinkCode } from "../src/device/link-code";
import {
  draftClaimable,
  draftPaymentLink,
} from "../src/stellar/asset-envelopes";
import { draftPayment } from "../src/stellar/envelopes";
import { baseFee, networkPassphrase, usdc } from "../src/stellar/network";
import {
  DeviceWallet,
  knownPhrase,
  nowSeconds,
  signingKey,
} from "./device-fixtures";
import { addressOf } from "./test-keys";

export const linkKeypairOf = (code: LinkCode) =>
  Keypair.fromRawEd25519Seed(
    Buffer.from(
      hkdf(
        sha256,
        base58.decode(code).slice(1, 17),
        new TextEncoder().encode("orchid-payment-link-code-v1"),
        new TextEncoder().encode(networkPassphrase),
        32,
      ),
    ),
  );

export const linkFixture = () => {
  const code = generateLinkCode();

  return { code, keypair: linkKeypairOf(code) };
};

export const seededDeviceWallet = (
  reserveSponsor = addressOf(Keypair.random()),
) =>
  new DeviceWallet({
    phrase: knownPhrase,
    address: addressOf(signingKey(knownPhrase)),
    username: Schema.decodeSync(Username)("maria"),
    reserveSponsor,
  });

export const sendActors = () => {
  const sponsor = addressOf(Keypair.random());
  const wallet = seededDeviceWallet(sponsor);
  const exchange = addressOf(Keypair.random());
  const pedro = addressOf(Keypair.random());
  const stranger = addressOf(Keypair.random());

  const pedroProfile = new Profile({
    username: Schema.decodeSync(Username)("pedro"),
    address: pedro,
  });

  return {
    wallet,
    sender: wallet.address,
    sponsor,
    exchange,
    pedro,
    stranger,
    pedroProfile,
    muxed: (id: string) =>
      Schema.decodeSync(DestinationAddress)(
        new MuxedAccount(new Account(exchange, "0"), id).accountId(),
      ),
    payment: (opts: {
      readonly to: DestinationAddress;
      readonly amount: PositiveAmount;
      readonly memo?: PaymentMemo;
      readonly sequence?: string;
      readonly lifetime?: number;
      readonly at?: number;
    }) => {
      const at = opts.at ?? nowSeconds();

      return draftPayment({
        source: new Account(wallet.address, opts.sequence ?? "100"),
        to: opts.to,
        asset: baseAsset,
        amount: opts.amount,
        memo: opts.memo,
        minTime: at,
        maxTime: at + (opts.lifetime ?? 120),
      });
    },
    claimable: (opts: {
      readonly to: AccountAddress;
      readonly amount: PositiveAmount;
      readonly reserveSponsor?: AccountAddress;
    }) => {
      const at = nowSeconds();

      return draftClaimable({
        source: new Account(wallet.address, "100"),
        reserveSponsor: opts.reserveSponsor ?? sponsor,
        to: opts.to,
        asset: baseAsset,
        amount: opts.amount,
        minTime: at,
        maxTime: at + 120,
      });
    },
    paymentLink: (opts: {
      readonly to: AccountAddress;
      readonly asset?: Asset;
      readonly amount: PositiveAmount;
      readonly reserveSponsor?: AccountAddress;
      readonly at?: number;
    }) => {
      const at = opts.at ?? nowSeconds();

      return draftPaymentLink({
        source: new Account(wallet.address, "100"),
        reserveSponsor: opts.reserveSponsor ?? sponsor,
        to: opts.to,
        asset: opts.asset ?? baseAsset,
        amount: opts.amount,
        minTime: at,
        maxTime: at + 120,
      });
    },
  };
};

export const withExtraPayment = (
  envelope: UnsignedEnvelope,
  destination: AccountAddress,
  source?: AccountAddress,
) => {
  const drafted = TransactionBuilder.fromXDR(envelope, networkPassphrase);

  if (!(drafted instanceof Transaction))
    throw new Error("Draft must be a transaction");

  return Schema.decodeSync(UnsignedEnvelope)(
    TransactionBuilder.cloneFrom(drafted, { fee: baseFee })
      .addOperation(
        Operation.payment({ source, destination, asset: usdc, amount: "1" }),
      )
      .build()
      .toXDR(),
  );
};
