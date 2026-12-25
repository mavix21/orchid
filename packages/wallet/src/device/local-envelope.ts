import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AccountAddress } from "../contract";
import { canonicalTuple, sha256 } from "./canonical-digest";
import { SecretPhrase } from "./secret-phrase";
import { phraseAddress } from "./signing";
import { decryptText, encryptText } from "./text-seal";
import {
  LocalPhraseEnvelope,
  type LocalEnvelopeContext,
  envelopeIvLength,
  installationSaltLength,
  localEnvelopeVersion,
  matchesEnvelopeContext,
} from "./sealed-records";

export { LocalPhraseEnvelope, localEnvelopeVersion } from "./sealed-records";

const encoder = new TextEncoder();

export class EnvelopeSealed extends Data.TaggedClass("EnvelopeSealed")<{
  readonly envelope: LocalPhraseEnvelope;
}> {}

export class PhraseOpened extends Data.TaggedClass("PhraseOpened")<{
  readonly phrase: Redacted.Redacted<SecretPhrase>;
}> {}

export class CorruptEnvelope extends Schema.TaggedClass<CorruptEnvelope>()(
  "CorruptEnvelope",
  {},
) {}

export interface LocalPhrasePrfContext {
  readonly network: string;
  readonly address: AccountAddress;
  readonly salt: Uint8Array;
}

export interface SealLocalEnvelopeInput extends LocalEnvelopeContext {
  readonly phrase: SecretPhrase;
  readonly salt: Uint8Array;
}

const versionTag = encoder.encode(`v${localEnvelopeVersion}`);

export const freshInstallationSalt = (): Uint8Array<ArrayBuffer> =>
  crypto.getRandomValues(new Uint8Array(installationSaltLength));

export const localPhrasePrfInput = (
  context: LocalPhrasePrfContext,
): Effect.Effect<Uint8Array<ArrayBuffer>> =>
  sha256(
    canonicalTuple([
      encoder.encode("orchid-prf"),
      encoder.encode("device-phrase"),
      versionTag,
      encoder.encode(context.network),
      encoder.encode(context.address),
      context.salt,
    ]),
  );

const envelopeKeyInfo = (context: LocalEnvelopeContext) =>
  canonicalTuple([
    encoder.encode("orchid-device-phrase-key"),
    versionTag,
    encoder.encode(context.network),
    encoder.encode(context.address),
    encoder.encode(context.credentialId),
  ]);

const envelopeAad = (
  context: LocalEnvelopeContext & { readonly salt: Uint8Array },
) =>
  canonicalTuple([
    encoder.encode("orchid-device-phrase-aad"),
    versionTag,
    encoder.encode(context.network),
    encoder.encode(context.address),
    encoder.encode(context.credentialId),
    context.salt,
  ]);

const envelopeTerms = (
  context: LocalEnvelopeContext & { readonly salt: Uint8Array },
  iv: Uint8Array,
) => ({
  salt: Uint8Array.from(context.salt),
  info: envelopeKeyInfo(context),
  iv,
  additionalData: envelopeAad(context),
});

export const sealLocalEnvelope = Effect.fn("Device.sealLocalEnvelope")(
  function* (
    input: SealLocalEnvelopeInput,
    prf: Redacted.Redacted<Uint8Array<ArrayBuffer>>,
  ): Effect.fn.Return<EnvelopeSealed | CorruptEnvelope> {
    if (
      input.network.length === 0 ||
      input.salt.byteLength !== installationSaltLength ||
      Redacted.value(prf).byteLength === 0 ||
      phraseAddress(input.phrase) !== input.address
    )
      return new CorruptEnvelope();

    const salt = Uint8Array.from(input.salt);

    const context = {
      network: input.network,
      address: input.address,
      credentialId: input.credentialId,
      salt,
    };

    const iv = crypto.getRandomValues(new Uint8Array(envelopeIvLength));

    const ciphertext = yield* encryptText(
      prf,
      envelopeTerms(context, iv),
      input.phrase,
    );

    if (Option.isNone(ciphertext)) return new CorruptEnvelope();

    return new EnvelopeSealed({
      envelope: new LocalPhraseEnvelope({
        version: localEnvelopeVersion,
        network: input.network,
        address: input.address,
        credentialId: input.credentialId,
        salt,
        iv,
        ciphertext: ciphertext.value,
      }),
    });
  },
);

export const openLocalEnvelope = Effect.fn("Device.openLocalEnvelope")(
  function* (
    envelope: LocalPhraseEnvelope,
    expected: LocalEnvelopeContext,
    prf: Redacted.Redacted<Uint8Array<ArrayBuffer>>,
  ): Effect.fn.Return<PhraseOpened | CorruptEnvelope> {
    if (
      !matchesEnvelopeContext(envelope, expected) ||
      Redacted.value(prf).byteLength === 0
    )
      return new CorruptEnvelope();

    const context = { ...expected, salt: envelope.salt };

    const decodedText = yield* decryptText(
      prf,
      envelopeTerms(context, envelope.iv),
      envelope.ciphertext,
    );

    if (Option.isNone(decodedText)) return new CorruptEnvelope();

    const phrase = Schema.decodeUnknownOption(SecretPhrase)(decodedText.value);

    if (
      Option.isNone(phrase) ||
      phraseAddress(phrase.value) !== expected.address
    )
      return new CorruptEnvelope();

    return new PhraseOpened({ phrase: Redacted.make(phrase.value) });
  },
);
