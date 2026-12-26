import { expect, it } from "@effect/vitest";
import { Keypair } from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { WalletSettings } from "../src/server/settings.server";
import { signingKeys } from "../src/stellar/signing-keys.server";
import { randomAddress } from "./test-keys";

const original = {
  reserveSponsorAddress: randomAddress(),
  reserveSponsor: Keypair.random(),
  feePayerAddress: randomAddress(),
  feePayer: Keypair.random(),
};

const keysOf = (configured: typeof original) =>
  signingKeys.pipe(
    Effect.provide(
      Layer.succeed(WalletSettings, {
        rpcUrl: "https://ledger.unused.test",
        reserveSponsorAddress: configured.reserveSponsorAddress,
        reserveSponsorSecret: Redacted.make(configured.reserveSponsor.secret()),
        feePayerAddress: configured.feePayerAddress,
        feePayerSecret: Redacted.make(configured.feePayer.secret()),
        passkeyOrigins: [],
        humanCheckSecret: Redacted.make("unused"),
        sessionSecret: Redacted.make("unused"),
      }),
    ),
  );

it.effect.each([
  {
    name: "reserve sponsor",
    rotated: { ...original, reserveSponsor: Keypair.random() },
  },
  { name: "fee payer", rotated: { ...original, feePayer: Keypair.random() } },
])(
  "signs with the new $name key under the same address once its secret rotates",
  ({ rotated }) =>
    Effect.gen(function* () {
      yield* keysOf(original);

      const { reserveSponsor, feePayer } = yield* keysOf(rotated);

      expect({
        reserveSponsor: [
          reserveSponsor.address,
          reserveSponsor.signer.publicKey(),
        ],
        feePayer: [feePayer.address, feePayer.signer.publicKey()],
      }).toEqual({
        reserveSponsor: [
          original.reserveSponsorAddress,
          rotated.reserveSponsor.publicKey(),
        ],
        feePayer: [original.feePayerAddress, rotated.feePayer.publicKey()],
      });
    }),
);

it.effect.each([
  {
    name: "address",
    shared: { ...original, feePayerAddress: original.reserveSponsorAddress },
  },
  {
    name: "signing key",
    shared: { ...original, feePayer: original.reserveSponsor },
  },
])("refuses one $name for both operating accounts", ({ shared }) =>
  Effect.gen(function* () {
    const refused = yield* keysOf(shared).pipe(Effect.exit);

    expect(Exit.hasDies(refused)).toBe(true);
  }),
);
