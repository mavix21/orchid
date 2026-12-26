import { expect, it } from "@effect/vitest";
import { Account, Keypair, type Transaction } from "@stellar/stellar-sdk";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { PositiveAmount, baseAsset } from "../src/contract";
import { Chain, SigningAuthorityMissing } from "../src/server/Chain.server";
import {
  draftOpening,
  draftPayment,
  signingPayload,
} from "../src/stellar/envelopes";
import {
  accountEntryXdr,
  chainWithHttp,
  httpClientAnswering,
  jsonResponse,
  operatingEntries,
  rpcMethod,
  rpcOk,
  signedForBy,
  submittedTransaction,
} from "./rpc-answering";
import {
  address,
  chainReading,
  decodeFeeBump,
  holder,
  seal,
} from "./sealing-fixtures";
import {
  channel,
  feePayer,
  feePayerAccount,
  reserveSponsor,
  rotatedSigners,
  sponsorAccount,
} from "./stellar-settings";
import { randomAddress } from "./test-keys";

const openingDraft = (now: number) =>
  draftOpening({
    channel: new Account(channel, "123"),
    reserveSponsor,
    address,
    createAccount: true,
    minTime: now,
    maxTime: now + 120,
  });

const paymentDraft = (now: number) =>
  draftPayment({
    asset: baseAsset,
    source: new Account(address, "123"),
    to: randomAddress(),
    amount: Schema.decodeSync(PositiveAmount)("1"),
    minTime: now,
    maxTime: now + 120,
  });

const ownKeyEntry = (account: Keypair) => ({
  xdr: accountEntryXdr(account, 1n),
});

it.live.each([
  {
    name: "reserve sponsor",
    draft: openingDraft,
    before: { ...rotatedSigners, reserveSponsor: sponsorAccount },
    entriesBefore: [
      ownKeyEntry(sponsorAccount),
      signedForBy(feePayerAccount, rotatedSigners.feePayer),
    ],
    entriesAfter: operatingEntries,
  },
  {
    name: "fee payer, whatever the reserve sponsor's authority,",
    draft: paymentDraft,
    before: { ...rotatedSigners, feePayer: feePayerAccount },
    entriesBefore: [ownKeyEntry(feePayerAccount)],
    entriesAfter: [signedForBy(feePayerAccount, rotatedSigners.feePayer)],
  },
])(
  "an approval given before the $name signer rotates seals the same transaction after it",
  ({ draft, before, entriesBefore, entriesAfter }) =>
    Effect.gen(function* () {
      const now = Math.floor(Date.now() / 1000);
      const envelope = draft(now);

      const sealed = yield* Effect.all([
        seal(envelope, now + 120, chainReading(entriesBefore, before)),
        seal(envelope, now + 120, chainReading(entriesAfter)),
      ]);

      expect(
        sealed.map((entry) => {
          const outer = decodeFeeBump(entry.envelope);

          return [outer.feeSource, outer.innerTransaction.hash()];
        }),
      ).toEqual(Array(2).fill([feePayer, signingPayload(envelope)]));
      expect(
        sealed.map((entry, index) => {
          const outer = decodeFeeBump(entry.envelope);
          const { feePayer: signer } = index === 0 ? before : rotatedSigners;

          return outer.signatures.map((signature) =>
            signer.verify(outer.hash(), signature.signature.toBytes()),
          );
        }),
      ).toEqual([[true], [true]]);
    }),
);

const sponsorSigned = signedForBy(
  sponsorAccount,
  rotatedSigners.reserveSponsor,
);

const feePayerSigned = signedForBy(feePayerAccount, rotatedSigners.feePayer);

it.live.each([
  {
    name: "a reserve sponsor signer the account never added",
    entries: [ownKeyEntry(sponsorAccount), feePayerSigned],
    accounts: [reserveSponsor],
  },
  {
    name: "a reserve sponsor signer below the medium threshold",
    entries: [
      signedForBy(
        sponsorAccount,
        rotatedSigners.reserveSponsor,
        1,
        [0, 1, 2, 2],
      ),
      feePayerSigned,
    ],
    accounts: [reserveSponsor],
  },
  {
    name: "a fee payer signer the account never added",
    entries: [sponsorSigned, ownKeyEntry(feePayerAccount)],
    accounts: [feePayer],
  },
  {
    name: "a retired fee payer key",
    signers: { ...rotatedSigners, feePayer: feePayerAccount },
    draft: paymentDraft,
    entries: [sponsorSigned, feePayerSigned],
    accounts: [feePayer],
  },
  {
    name: "operating accounts missing from the ledger",
    entries: [],
    accounts: [feePayer, reserveSponsor],
  },
])(
  "refuses to sign with $name",
  ({ entries, accounts, signers, draft = openingDraft }) =>
    Effect.gen(function* () {
      const now = Math.floor(Date.now() / 1000);

      const refused = yield* seal(
        draft(now),
        now + 120,
        chainReading(entries, signers),
      ).pipe(Effect.exit);

      expect(Option.map(Exit.getCause(refused), Cause.squash)).toEqual(
        Option.some(new SigningAuthorityMissing({ accounts })),
      );
    }),
);

it.live.each([
  {
    name: "merges a received link account while the reserve sponsor key it trusts signs",
    signer: sponsorAccount,
    merges: [{ source: address, destination: reserveSponsor }],
  },
  {
    name: "leaves a received link account pending once that key is rotated out",
    signer: rotatedSigners.reserveSponsor,
    merges: [],
  },
])("cleanup $name", ({ signer, merges }) =>
  Effect.gen(function* () {
    const submitted: Array<Transaction> = [];

    const http = httpClientAnswering((req) =>
      Effect.sync(() => {
        if (rpcMethod(req) === "sendTransaction") {
          submitted.push(
            decodeFeeBump(submittedTransaction(req)).innerTransaction,
          );

          return jsonResponse(rpcOk({ status: "PENDING" }));
        }

        return jsonResponse(
          rpcOk({
            entries: [signedForBy(holder, sponsorAccount), feePayerSigned],
            latestLedger: 100,
          }),
        );
      }),
    );

    const gone = yield* Chain.use((c) => c.cleanUpLink(address)).pipe(
      Effect.provide(
        chainWithHttp(http, { ...rotatedSigners, reserveSponsor: signer }),
      ),
    );

    expect(gone).toBe(false);
    expect(
      submitted.map((tx) => ({
        source: tx.source,
        destination: tx.operations.flatMap((op) =>
          op.type === "accountMerge" ? [op.destination] : [],
        )[0],
      })),
    ).toEqual(merges);
  }),
);
