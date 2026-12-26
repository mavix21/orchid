import { expect, it } from "@effect/vitest";
import { Account, Keypair, xdr } from "@stellar/stellar-sdk";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import { PositiveAmount, UnclaimedFundsId, baseAsset } from "../src/contract";
import { Chain, SigningAuthorityMissing } from "../src/server/Chain.server";
import {
  draftOpening,
  draftPayment,
  signingPayload,
} from "../src/stellar/envelopes";
import { defaultRpcTimeout } from "../src/server/settings.server";
import { stellarRpc } from "../src/stellar/ledger.server";
import { draftLinkReceive } from "../src/stellar/link-receive";
import { missingAuthorities } from "../src/stellar/signing-authority.server";
import {
  accountEntryXdr,
  operatingEntries,
  rpcAnswering,
  rpcOk,
  signedForBy,
  testRpcUrl,
} from "./rpc-answering";
import {
  address,
  chainReading,
  decodeFeeBump,
  decodeTx,
  holder,
  seal,
} from "./sealing-fixtures";
import {
  channel,
  cleanupKeys,
  feePayer,
  feePayerAccount,
  linkCleanupFallback,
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
  {
    name: "fee payer, on the same channel,",
    draft: openingDraft,
    before: { ...rotatedSigners, feePayer: feePayerAccount },
    entriesBefore: [
      signedForBy(sponsorAccount, rotatedSigners.reserveSponsor),
      ownKeyEntry(feePayerAccount),
    ],
    entriesAfter: operatingEntries,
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

const received = decodeTx(
  draftLinkReceive({
    channel: new Account(channel, "123"),
    link: address,
    reserveSponsor,
    ...cleanupKeys,
    createsLinkAccount: true,
    destination: randomAddress(),
    unclaimedFunds: Schema.decodeSync(UnclaimedFundsId)(
      `00000000${"ab".repeat(32)}`,
    ),
    asset: baseAsset,
    amount: Schema.decodeSync(PositiveAmount)("1"),
    minTime: 0,
    maxTime: 120,
  }),
).operations.filter((op) => op.type === "setOptions");

const receivedLink = {
  xdr: accountEntryXdr(holder, 1n, 2, {
    thresholds: received.reduce(
      (current, op) =>
        new Uint8Array([
          op.masterWeight ?? current[0] ?? 1,
          op.lowThreshold ?? current[1] ?? 0,
          op.medThreshold ?? current[2] ?? 0,
          op.highThreshold ?? current[3] ?? 0,
        ]),
      new Uint8Array([1, 0, 0, 0]),
    ),
    signers: received.flatMap(({ signer }) =>
      signer?.ed25519PublicKey === undefined
        ? []
        : [
            new xdr.Signer({
              key: xdr.SignerKey.signerKeyTypeEd25519(
                Keypair.fromPublicKey(signer.ed25519PublicKey).rawPublicKey(),
              ),
              weight: Number(signer.weight),
            }),
          ],
    ),
  }),
};

const legacyLink = signedForBy(holder, sponsorAccount);
const originalSponsor = { ...rotatedSigners, reserveSponsor: sponsorAccount };

const mergedBy = (signer: Keypair) =>
  Option.some({
    feeSource: feePayer,
    source: address,
    destination: reserveSponsor,
    signedBy: signer.publicKey(),
  });

it.live.each([
  {
    name: "merges a received link with the cleanup signer, whatever the reserve sponsor's key",
    link: receivedLink,
    signers: rotatedSigners,
    merge: mergedBy(rotatedSigners.linkCleanup),
  },
  {
    name: "leaves a received link pending when only the reserve sponsor's key remains",
    link: receivedLink,
    signers: { ...originalSponsor, linkCleanup: Keypair.random() },
    merge: Option.none(),
  },
  {
    name: "merges a legacy received link while the reserve sponsor key it trusts signs",
    link: legacyLink,
    signers: originalSponsor,
    merge: mergedBy(sponsorAccount),
  },
  {
    name: "leaves a legacy received link pending once that key is rotated out",
    link: legacyLink,
    signers: rotatedSigners,
    merge: Option.none(),
  },
  {
    name: "never merges an account its holder still controls",
    link: ownKeyEntry(holder),
    signers: originalSponsor,
    merge: Option.none(),
  },
])("cleanup $name", ({ link, signers, merge }) =>
  Effect.gen(function* () {
    const cleanup = yield* Chain.use((c) => c.sealLinkCleanup(address)).pipe(
      Effect.provide(chainReading([link, feePayerSigned], signers)),
    );

    expect(
      Option.map(cleanup, ({ envelope }) => {
        const { feeSource, innerTransaction } = decodeFeeBump(envelope);
        const [signature] = innerTransaction.signatures;

        return {
          feeSource,
          source: innerTransaction.source,
          destination: innerTransaction.operations.flatMap((op) =>
            op.type === "accountMerge" ? [op.destination] : [],
          )[0],
          signedBy: Object.values(signers)
            .find(
              (signer) =>
                signature !== undefined &&
                signer.verify(
                  innerTransaction.hash(),
                  signature.signature.toBytes(),
                ),
            )
            ?.publicKey(),
        };
      }),
    ).toEqual(merge);
  }),
);

it.live(
  "the offline fallback alone can merge a received link, and the link's own key cannot",
  () =>
    Effect.gen(function* () {
      const rpc = stellarRpc(
        yield* HttpClient.HttpClient,
        testRpcUrl,
        defaultRpcTimeout,
      );

      const missing = yield* missingAuthorities(rpc)([
        { address, signer: linkCleanupFallback, threshold: "high" },
        { address, signer: holder, threshold: "high" },
      ]);

      expect(missing.map(({ signer }) => signer)).toEqual([holder]);
    }).pipe(
      Effect.provide(
        rpcAnswering(() =>
          rpcOk({ entries: [receivedLink], latestLedger: 100 }),
        ),
      ),
    ),
);
