import { expect, it } from "@effect/vitest";
import { Keypair, xdr } from "@stellar/stellar-sdk";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AccountAddress } from "../src/contract";
import { accountFromEntries } from "../src/stellar/ledger.server";
import { accountEntryXdr } from "./rpc-answering";

const holder = Keypair.random();

const sponsor = Schema.decodeSync(AccountAddress)(Keypair.random().publicKey());

const sponsoringAnother = xdr.AccountEntryExt.v1(
  new xdr.AccountEntryExtensionV1({
    liabilities: new xdr.Liabilities({ buying: 0n, selling: 0n }),
    ext: xdr.AccountEntryExtensionV1Ext.v2(
      new xdr.AccountEntryExtensionV2({
        numSponsored: 0,
        numSponsoring: 1,
        signerSponsoringIDs: [],
        ext: xdr.AccountEntryExtensionV2Ext.v0(),
      }),
    ),
  }),
);

const signer = new xdr.Signer({
  key: xdr.SignerKey.signerKeyTypeEd25519(Keypair.random().rawPublicKey()),
  weight: 1,
});

it.each([
  ["a funded account with default settings", { balance: 10000000n }, true],
  ["a subentry", { numSubEntries: 1 }, false],
  ["an extra signer", { signers: [signer] }, false],
  ["a changed threshold", { thresholds: new Uint8Array([1, 1, 1, 1]) }, false],
  [
    "a disabled master key",
    { thresholds: new Uint8Array([0, 0, 0, 0]) },
    false,
  ],
  ["the immutable flag", { flags: 4 }, false],
  ["a sponsored entry it pays for", { ext: sponsoringAnother }, false],
])(
  "a link account with %s is read as untouched: %s",
  (_name, overrides, untouched) => {
    const state = Option.getOrThrow(
      accountFromEntries(
        [{ xdr: accountEntryXdr(holder, 1n, 0, overrides) }],
        100,
        sponsor,
      ),
    );

    expect(state.untouched).toBe(untouched);
  },
);
