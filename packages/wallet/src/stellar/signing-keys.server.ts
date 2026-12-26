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
  linkCleanupSecret: string,
) => {
  const feePayerSigner = Keypair.fromSecret(feePayerSecret);

  return {
    reserveSponsorSecret,
    feePayerSecret,
    linkCleanupSecret,
    reserveSponsorSigner: Keypair.fromSecret(reserveSponsorSecret),
    feePayerSigner,
    linkCleanupSigner: Keypair.fromSecret(linkCleanupSecret),
    channels: channelKeypairs(feePayerSigner),
    sandboxPartner: sandboxPartnerKeypair(feePayerSigner),
  };
};

let isolateKeys: ReturnType<typeof derivedKeys> | undefined;

export const signingKeys = Effect.gen(function* () {
  const settings = yield* WalletSettings;
  const reserveSponsorSecret = Redacted.value(settings.reserveSponsorSecret);
  const feePayerSecret = Redacted.value(settings.feePayerSecret);
  const linkCleanupSecret = Redacted.value(settings.linkCleanupSecret);

  if (
    settings.reserveSponsorAddress === settings.feePayerAddress ||
    reserveSponsorSecret === feePayerSecret
  )
    return yield* Effect.die(
      new Error(
        "The reserve sponsor and the fee payer need distinct addresses and signing keys",
      ),
    );

  if (
    isolateKeys?.reserveSponsorSecret !== reserveSponsorSecret ||
    isolateKeys.feePayerSecret !== feePayerSecret ||
    isolateKeys.linkCleanupSecret !== linkCleanupSecret
  )
    isolateKeys = derivedKeys(
      reserveSponsorSecret,
      feePayerSecret,
      linkCleanupSecret,
    );

  const {
    reserveSponsorSigner,
    feePayerSigner,
    linkCleanupSigner,
    channels,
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
    ...[feePayerSigner, sandboxPartner, ...channels].map((key) =>
      key.publicKey(),
    ),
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
    sandboxPartner,
  };
});
