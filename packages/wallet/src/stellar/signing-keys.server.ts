import { Keypair } from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { AccountAddress } from "../contract";
import { addressRules } from "../address-rules";
import { WalletSettings } from "../server/settings.server";
import { channelKeypairs } from "./channel-pool.server";
import { sandboxPartnerKeypair } from "./sandbox-partner";

export interface OperatingAccount {
  readonly address: AccountAddress;
  readonly signer: Keypair;
}

export interface LinkCleanupKeys {
  readonly signer: Keypair;
  readonly signerAddress: AccountAddress;
  readonly fallbackAddress: AccountAddress;
}

const derivedKeys = (
  reserveSponsorSecret: string,
  feePayerSecret: string,
  channelSecret: string,
  linkCleanupSecret: string,
) => {
  const feePayerSigner = Keypair.fromSecret(feePayerSecret);
  const channelRoot = Keypair.fromSecret(channelSecret);

  return {
    reserveSponsorSecret,
    feePayerSecret,
    channelSecret,
    linkCleanupSecret,
    reserveSponsorSigner: Keypair.fromSecret(reserveSponsorSecret),
    feePayerSigner,
    linkCleanupSigner: Keypair.fromSecret(linkCleanupSecret),
    channelRoot,
    channels: channelKeypairs(channelRoot),
    legacyChannels: channelKeypairs(feePayerSigner),
    sandboxPartner: sandboxPartnerKeypair(feePayerSigner),
  };
};

let isolateKeys: ReturnType<typeof derivedKeys> | undefined;

export const signingKeys = Effect.gen(function* () {
  const settings = yield* WalletSettings;
  const reserveSponsorSecret = Redacted.value(settings.reserveSponsorSecret);
  const feePayerSecret = Redacted.value(settings.feePayerSecret);
  const channelSecret = Redacted.value(settings.channelSecret);
  const linkCleanupSecret = Redacted.value(settings.linkCleanupSecret);

  if (
    settings.reserveSponsorAddress === settings.feePayerAddress ||
    new Set([reserveSponsorSecret, feePayerSecret, channelSecret]).size < 3
  )
    return yield* Effect.die(
      new Error(
        "The reserve sponsor and the fee payer need distinct addresses, and signing keys distinct from each other and from the channel secret",
      ),
    );

  if (
    isolateKeys?.reserveSponsorSecret !== reserveSponsorSecret ||
    isolateKeys.feePayerSecret !== feePayerSecret ||
    isolateKeys.channelSecret !== channelSecret ||
    isolateKeys.linkCleanupSecret !== linkCleanupSecret
  )
    isolateKeys = derivedKeys(
      reserveSponsorSecret,
      feePayerSecret,
      channelSecret,
      linkCleanupSecret,
    );

  const {
    reserveSponsorSigner,
    feePayerSigner,
    linkCleanupSigner,
    channelRoot,
    channels,
    legacyChannels,
    sandboxPartner,
  } = isolateKeys;

  const linkCleanup: LinkCleanupKeys = {
    signer: linkCleanupSigner,
    signerAddress: Schema.decodeSync(AccountAddress)(
      linkCleanupSigner.publicKey(),
    ),
    fallbackAddress: settings.linkCleanupFallbackAddress,
  };

  const otherAddresses = [
    settings.reserveSponsorAddress,
    reserveSponsorSigner.publicKey(),
    settings.feePayerAddress,
    ...[
      feePayerSigner,
      sandboxPartner,
      channelRoot,
      ...channels,
      ...legacyChannels,
    ].map((key) => key.publicKey()),
  ];

  if (
    !addressRules.hasValidChecksum(linkCleanup.fallbackAddress) ||
    linkCleanup.signerAddress === linkCleanup.fallbackAddress ||
    otherAddresses.includes(linkCleanup.signerAddress) ||
    otherAddresses.includes(linkCleanup.fallbackAddress)
  )
    return yield* Effect.die(
      new Error(
        "The link cleanup signer and its fallback need valid keys distinct from each other and from every other key the application holds",
      ),
    );

  return {
    reserveSponsor: {
      address: settings.reserveSponsorAddress,
      signer: reserveSponsorSigner,
    },
    feePayer: { address: settings.feePayerAddress, signer: feePayerSigner },
    linkCleanup,
    channels,
    legacyChannels,
    sandboxPartner,
  };
});
