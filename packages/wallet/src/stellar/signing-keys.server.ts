import { Keypair } from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { WalletSettings } from "../server/settings.server";
import { channelKeypairs } from "./channel-pool.server";
import { sandboxPartnerKeypair } from "./sandbox-partner";

const derivedKeys = (reserveSponsorSecret: string, feePayerSecret: string) => {
  const feePayer = Keypair.fromSecret(feePayerSecret);

  return {
    reserveSponsorSecret,
    feePayerSecret,
    sponsor: Keypair.fromSecret(reserveSponsorSecret),
    feePayer,
    channels: channelKeypairs(feePayer),
    sandboxPartner: sandboxPartnerKeypair(feePayer),
  };
};

let isolateKeys: ReturnType<typeof derivedKeys> | undefined;

export const signingKeys = Effect.map(WalletSettings, (settings) => {
  const reserveSponsorSecret = Redacted.value(settings.reserveSponsorSecret);
  const feePayerSecret = Redacted.value(settings.feePayerSecret);

  if (
    isolateKeys?.reserveSponsorSecret !== reserveSponsorSecret ||
    isolateKeys.feePayerSecret !== feePayerSecret
  )
    isolateKeys = derivedKeys(reserveSponsorSecret, feePayerSecret);

  return isolateKeys;
});
