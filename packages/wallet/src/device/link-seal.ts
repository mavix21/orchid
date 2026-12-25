import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { AccountAddress, CredentialId } from "../contract";
import { canonicalTuple, sha256 } from "./canonical-digest";
import { LinkCode, linkAddressOf } from "./link-code";
import {
  SealedLinkCode,
  aesGcmTagLength,
  envelopeIvLength,
  linkSealVersion,
} from "./sealed-records";
import { decryptText, encryptText } from "./text-seal";

export { SealedLinkCode, linkSealVersion };

const linkSealDomain = "orchid-payment-link-code-v2";

const encoder = new TextEncoder();

export class LinkCodeOpened extends Data.TaggedClass("LinkCodeOpened")<{
  readonly code: Redacted.Redacted<LinkCode>;
}> {}

export class SavedLinkCorrupt extends Schema.TaggedClass<SavedLinkCorrupt>()(
  "SavedLinkCorrupt",
  {},
) {}

export interface LinkPrfContext {
  readonly network: string;
  readonly wallet: AccountAddress;
  readonly address: AccountAddress;
}

export interface LinkSealContext extends LinkPrfContext {
  readonly credentialId: CredentialId;
}

const linkTuple = (context: LinkPrfContext) =>
  canonicalTuple([
    encoder.encode(linkSealDomain),
    encoder.encode(context.network),
    encoder.encode(context.wallet),
    encoder.encode(context.address),
  ]);

export const linkPrfInput = (
  context: LinkPrfContext,
): Effect.Effect<Uint8Array<ArrayBuffer>> => sha256(linkTuple(context));

const linkTerms = (context: LinkPrfContext, iv: Uint8Array) => ({
  salt: new Uint8Array(),
  info: encoder.encode(linkSealDomain),
  iv,
  additionalData: linkTuple(context),
});

export const sealLinkCode = Effect.fn("Device.sealLinkCode")(function* (
  context: LinkSealContext,
  code: LinkCode,
  prf: Redacted.Redacted<Uint8Array<ArrayBuffer>>,
): Effect.fn.Return<Option.Option<SealedLinkCode>> {
  if (
    context.network.length === 0 ||
    Redacted.value(prf).byteLength === 0 ||
    !Option.contains(linkAddressOf(code), context.address)
  )
    return Option.none();

  const iv = crypto.getRandomValues(new Uint8Array(envelopeIvLength));
  const ciphertext = yield* encryptText(prf, linkTerms(context, iv), code);

  return Option.map(
    ciphertext,
    (sealed) =>
      new SealedLinkCode({
        version: linkSealVersion,
        network: context.network,
        wallet: context.wallet,
        address: context.address,
        credentialId: context.credentialId,
        iv,
        ciphertext: sealed,
      }),
  );
});

export const matchesLinkContext = (
  sealed: SealedLinkCode,
  expected: LinkSealContext,
) =>
  sealed.network === expected.network &&
  sealed.wallet === expected.wallet &&
  sealed.address === expected.address &&
  sealed.credentialId === expected.credentialId &&
  sealed.iv.byteLength === envelopeIvLength &&
  sealed.ciphertext.byteLength > aesGcmTagLength;

export const openLinkCode = Effect.fn("Device.openLinkCode")(function* (
  sealed: SealedLinkCode,
  expected: LinkSealContext,
  prf: Redacted.Redacted<Uint8Array<ArrayBuffer>>,
): Effect.fn.Return<LinkCodeOpened | SavedLinkCorrupt> {
  if (
    !matchesLinkContext(sealed, expected) ||
    Redacted.value(prf).byteLength === 0
  )
    return new SavedLinkCorrupt();

  const text = yield* decryptText(
    prf,
    linkTerms(expected, sealed.iv),
    sealed.ciphertext,
  );

  const code = Option.flatMap(text, Schema.decodeUnknownOption(LinkCode));

  if (
    Option.isNone(code) ||
    !Option.contains(linkAddressOf(code.value), expected.address)
  )
    return new SavedLinkCorrupt();

  return new LinkCodeOpened({ code: Redacted.make(code.value) });
});
