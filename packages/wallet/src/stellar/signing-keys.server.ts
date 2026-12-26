import { Keypair } from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import type { AccountAddress } from "../contract";
import { WalletSettings } from "../server/settings.server";
import { channelKeypairs } from "./channel-pool.server";
import { sandboxPartnerKeypair } from "./sandbox-partner";

export interface OperatingAccount {
  readonly address: AccountAddress;
  readonly signer: Keypair;
}

const derivedKeys = (reserveSponsorSecret: string, feePayerSecret: string) => {
  const feePayerSigner = Keypair.fromSecret(feePayerSecret);

  return {
    reserveSponsorSecret,
    feePayerSecret,
    reserveSponsorSigner: Keypair.fromSecret(reserveSponsorSecret),
    feePayerSigner,
    channels: channelKeypairs(feePayerSigner),
    sandboxPartner: sandboxPartnerKeypair(feePayerSigner),
  };
};

let isolateKeys: ReturnType<typeof derivedKeys> | undefined;

export const signingKeys = Effect.gen(function* () {
  const settings = yield* WalletSettings;
  const reserveSponsorSecret = Redacted.value(settings.reserveSponsorSecret);
  const feePayerSecret = Redacted.value(settings.feePayerSecret);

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
    isolateKeys.feePayerSecret !== feePayerSecret
  )
    isolateKeys = derivedKeys(reserveSponsorSecret, feePayerSecret);

  const { reserveSponsorSigner, feePayerSigner, channels, sandboxPartner } =
    isolateKeys;

  return {
    reserveSponsor: {
      address: settings.reserveSponsorAddress,
      signer: reserveSponsorSigner,
    },
    feePayer: { address: settings.feePayerAddress, signer: feePayerSigner },
    channels,
    sandboxPartner,
  };
});
