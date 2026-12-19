import * as Schema from "effect/Schema";
import { AccountAddress, CredentialId, UnclaimedFundsId } from "../contract";

export const localEnvelopeVersion = 2;
export const installationSaltLength = 32;
export const envelopeIvLength = 12;
export const aesGcmTagLength = 16;

export class LocalPhraseEnvelope extends Schema.Class<LocalPhraseEnvelope>(
  "@workspace/wallet/LocalPhraseEnvelope",
)({
  version: Schema.Literal(localEnvelopeVersion),
  network: Schema.NonEmptyString,
  address: AccountAddress,
  credentialId: CredentialId,
  salt: Schema.Uint8ArrayFromBase64,
  iv: Schema.Uint8ArrayFromBase64,
  ciphertext: Schema.Uint8ArrayFromBase64,
}) {}

export interface LocalEnvelopeContext {
  readonly network: string;
  readonly address: AccountAddress;
  readonly credentialId: CredentialId;
}

export const matchesEnvelopeContext = (
  envelope: LocalPhraseEnvelope,
  expected: LocalEnvelopeContext,
): boolean =>
  expected.network.length > 0 &&
  envelope.version === localEnvelopeVersion &&
  envelope.network === expected.network &&
  envelope.address === expected.address &&
  envelope.credentialId === expected.credentialId &&
  envelope.salt.byteLength === installationSaltLength &&
  envelope.iv.byteLength === envelopeIvLength &&
  envelope.ciphertext.byteLength > aesGcmTagLength;

export const linkSealVersion = 2;

export class SealedLinkCode extends Schema.Class<SealedLinkCode>(
  "@workspace/wallet/SealedLinkCode",
)({
  version: Schema.Literal(linkSealVersion),
  network: Schema.NonEmptyString,
  wallet: AccountAddress,
  address: AccountAddress,
  credentialId: CredentialId,
  iv: Schema.Uint8ArrayFromBase64,
  ciphertext: Schema.Uint8ArrayFromBase64,
  unclaimedFunds: Schema.optional(UnclaimedFundsId),
}) {}
