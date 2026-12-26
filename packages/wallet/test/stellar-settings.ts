import { Keypair } from "@stellar/stellar-sdk";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { channelKeypair } from "../src/stellar/channel-pool.server";
import { WalletSettings } from "../src/server/settings.server";
import { passkeyOrigin } from "./ledger-world";
import { addressOf } from "./test-keys";

export const sponsorAccount = Keypair.random();
export const feePayerAccount = Keypair.random();
export const reserveSponsor = addressOf(sponsorAccount);
export const feePayer = addressOf(feePayerAccount);

export const rotatedSigners = {
  reserveSponsor: Keypair.random(),
  feePayer: Keypair.random(),
  linkCleanup: Keypair.random(),
};

export const channelRoot = Keypair.random();

export const linkCleanupFallback = Keypair.random();

export const cleanupKeys = {
  cleanupSigner: addressOf(rotatedSigners.linkCleanup),
  cleanupFallback: addressOf(linkCleanupFallback),
};

export const channel = addressOf(channelKeypair(channelRoot, 0));

export const settingsFor = (
  rpcUrl = "https://soroban-testnet.stellar.org",
  signers = rotatedSigners,
) =>
  Layer.succeed(WalletSettings, {
    rpcUrl,
    reserveSponsorAddress: reserveSponsor,
    reserveSponsorSecret: Redacted.make(signers.reserveSponsor.secret()),
    feePayerAddress: feePayer,
    feePayerSecret: Redacted.make(signers.feePayer.secret()),
    channelSecret: Redacted.make(channelRoot.secret()),
    linkCleanupSecret: Redacted.make(signers.linkCleanup.secret()),
    linkCleanupFallbackAddress: cleanupKeys.cleanupFallback,
    passkeyOrigins: [passkeyOrigin],
    humanCheckSecret: Redacted.make("human-check-secret"),
    sessionSecret: Redacted.make("session-secret"),
  });
