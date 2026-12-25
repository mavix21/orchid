import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

interface SealTerms {
  readonly salt: Uint8Array<ArrayBuffer>;
  readonly info: Uint8Array<ArrayBuffer>;
  readonly iv: Uint8Array;
  readonly additionalData: Uint8Array<ArrayBuffer>;
}

const sealKey = async (
  prf: Redacted.Redacted<Uint8Array<ArrayBuffer>>,
  { salt, info }: SealTerms,
  usage: "encrypt" | "decrypt",
) => {
  const rawPrf = Uint8Array.from(Redacted.value(prf));

  try {
    return await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt, info },
      await crypto.subtle.importKey("raw", rawPrf, "HKDF", false, [
        "deriveKey",
      ]),
      { name: "AES-GCM", length: 256 },
      false,
      [usage],
    );
  } finally {
    rawPrf.fill(0);
  }
};

const cipher = ({ iv, additionalData }: SealTerms) => ({
  name: "AES-GCM",
  iv: Uint8Array.from(iv),
  additionalData,
});

export const encryptText = (
  prf: Redacted.Redacted<Uint8Array<ArrayBuffer>>,
  terms: SealTerms,
  text: string,
) =>
  Effect.tryPromise(async () => {
    const key = await sealKey(prf, terms, "encrypt");
    const plaintext = encoder.encode(text);

    try {
      return new Uint8Array(
        await crypto.subtle.encrypt(cipher(terms), key, plaintext),
      );
    } finally {
      plaintext.fill(0);
    }
  }).pipe(Effect.option);

export const decryptText = (
  prf: Redacted.Redacted<Uint8Array<ArrayBuffer>>,
  terms: SealTerms,
  ciphertext: Uint8Array,
) =>
  Effect.tryPromise(async () => {
    const key = await sealKey(prf, terms, "decrypt");

    const plaintext = new Uint8Array(
      await crypto.subtle.decrypt(
        cipher(terms),
        key,
        Uint8Array.from(ciphertext),
      ),
    );

    try {
      return decoder.decode(plaintext);
    } finally {
      plaintext.fill(0);
    }
  }).pipe(Effect.option);
