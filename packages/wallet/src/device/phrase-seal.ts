import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { SealedPhrase } from "../contract";
import { SecretPhrase } from "./secret-phrase";
import { decryptText, encryptText } from "./text-seal";

const encoder = new TextEncoder();

export const backupSalt = Effect.promise(() =>
  crypto.subtle.digest(
    "SHA-256",
    encoder.encode("orchid secret phrase backup v1"),
  ),
).pipe(Effect.map((digest) => new Uint8Array(digest)));

const sealTerms = (iv: Uint8Array) => ({
  salt: new Uint8Array(),
  info: encoder.encode("orchid-secret-phrase-backup"),
  iv,
  additionalData: new Uint8Array(),
});

export const sealPhrase = Effect.fn("Device.sealPhrase")(function* (
  prf: Uint8Array<ArrayBuffer>,
  phrase: SecretPhrase,
) {
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const ciphertext = yield* encryptText(
    Redacted.make(prf),
    sealTerms(iv),
    phrase,
  ).pipe(Effect.flatMap(Effect.fromOption), Effect.orDie);

  return new SealedPhrase({ iv, ciphertext });
});

export const openPhrase = (
  prf: Uint8Array<ArrayBuffer>,
  sealed: SealedPhrase,
) =>
  decryptText(Redacted.make(prf), sealTerms(sealed.iv), sealed.ciphertext).pipe(
    Effect.map(Option.flatMap(Schema.decodeUnknownOption(SecretPhrase))),
  );
