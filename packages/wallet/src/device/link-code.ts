import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { AccountAddress } from "../contract";
import { deriveLinkKey } from "../device-network";
import type { LinkKey } from "./signing-scheme";
import { LinkCode, linkCodeEntropy } from "./link-code-schema";

export { LinkCode, generateLinkCode } from "./link-code-schema";

export const withLinkKey = <A>(
  code: LinkCode,
  use: (key: LinkKey) => A,
): Option.Option<A> =>
  Option.map(linkCodeEntropy(code), (entropy) => {
    try {
      return deriveLinkKey(entropy, use);
    } finally {
      entropy.fill(0);
    }
  });

export const linkAddressOf = (code: LinkCode) =>
  withLinkKey(code, (key) => key.address);

export const opensLink = (code: LinkCode, link: AccountAddress) =>
  Option.contains(linkAddressOf(code), link);

export const linkPath = (code: LinkCode) => `/r#${code}`;

export interface ReadLinkCode {
  readonly code: LinkCode;
  readonly link: AccountAddress;
}

export const readLinkCode = (fragment: string): Option.Option<ReadLinkCode> =>
  Option.flatMap(Schema.decodeUnknownOption(LinkCode)(fragment), (code) =>
    Option.map(linkAddressOf(code), (link) => ({ code, link })),
  );
