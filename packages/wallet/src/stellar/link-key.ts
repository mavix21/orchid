import { ed25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { StrKey } from "@stellar/stellar-sdk";
import * as Schema from "effect/Schema";
import { AccountAddress } from "../contract";
import type { LinkKey } from "../device/signing-scheme";
import { networkProfile } from "../contract/network-profile";

const encoder = new TextEncoder();
const linkKeySalt = encoder.encode("orchid-payment-link-code-v1");
const linkKeyInfo = encoder.encode(networkProfile.stellar.passphrase);

export const address = (publicKey: Uint8Array) =>
  Schema.decodeSync(AccountAddress)(StrKey.encodeEd25519PublicKey(publicKey));

export const withStellarLinkKey = <A>(
  entropy: Uint8Array,
  use: (key: LinkKey) => A,
) => {
  const seed = hkdf(sha256, entropy, linkKeySalt, linkKeyInfo, 32);

  try {
    return use({
      address: address(ed25519.getPublicKey(seed)),
      sign: (payload) => ed25519.sign(payload, seed),
    });
  } finally {
    seed.fill(0);
  }
};
