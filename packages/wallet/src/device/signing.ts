import { mnemonicToSeedSync } from "@scure/bip39";
import * as Option from "effect/Option";
import { HDKey } from "micro-key-producer/slip10.js";
import { Approval, type SigningRequest } from "../contract";
import { signingScheme } from "../device-network";
import { type LinkCode, withLinkKey } from "./link-code";
import type { SecretPhrase } from "./secret-phrase";

const withPhraseKey = <A>(phrase: SecretPhrase, use: (key: HDKey) => A) => {
  const seed = mnemonicToSeedSync(phrase);
  const node = HDKey.fromMasterSeed(seed).derive(signingScheme.derivationPath);

  try {
    return use(node);
  } finally {
    seed.fill(0);
    node.privateKey.fill(0);
    node.chainCode.fill(0);
  }
};

const approveRequest = (
  request: SigningRequest,
  sign: (payload: Uint8Array) => Uint8Array,
) =>
  new Approval({
    signature: sign(signingScheme.signingPayload(request.envelope)),
  });

export const phraseAddress = (phrase: SecretPhrase) =>
  withPhraseKey(phrase, (key) => signingScheme.address(key.publicKeyRaw));

export const approveWithPhrase = (
  phrase: SecretPhrase,
  request: SigningRequest,
) =>
  withPhraseKey(phrase, (key) =>
    approveRequest(request, (payload) => key.sign(payload)),
  );

export const approveWithLinkCode = (code: LinkCode, request: SigningRequest) =>
  Option.getOrThrow(
    withLinkKey(code, (key) => approveRequest(request, key.sign)),
  );
