import { expect, it } from "@effect/vitest";
import { Keypair } from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import {
  openSandboxPartner,
  SimulationOffTestnet,
} from "../scripts/testnet-funding";
import { AccountAddress } from "../src/contract";
import { WalletSettings } from "../src/server/settings.server";
import { channelKeypair } from "../src/stellar/channel-pool.server";
import { signingKeys } from "../src/stellar/signing-keys.server";
import { addressOf, randomAddress } from "./test-keys";

const original = {
  reserveSponsorAddress: randomAddress(),
  reserveSponsor: Keypair.random(),
  feePayerAddress: randomAddress(),
  feePayer: Keypair.random(),
  channelRoot: Keypair.random(),
  linkCleanup: Keypair.random(),
  linkCleanupFallback: randomAddress(),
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
        channelSecret: Redacted.make(configured.channelRoot.secret()),
        linkCleanupSecret: Redacted.make(configured.linkCleanup.secret()),
        linkCleanupFallbackAddress: configured.linkCleanupFallback,
        passkeyOrigins: [],
        humanCheckSecret: Redacted.make("unused"),
        sessionSecret: Redacted.make("unused"),
      }),
    ),
  );

it.effect.each([
  {
    name: "one address for both operating accounts",
    shared: { ...original, feePayerAddress: original.reserveSponsorAddress },
  },
  {
    name: "one signing key for both operating accounts",
    shared: { ...original, feePayer: original.reserveSponsor },
  },
  {
    name: "channels derived from the fee payer's key",
    shared: { ...original, channelRoot: original.feePayer },
  },
  {
    name: "a cleanup signer that is also the fallback",
    shared: {
      ...original,
      linkCleanupFallback: addressOf(original.linkCleanup),
    },
  },
  {
    name: "a cleanup signer shared with the reserve sponsor",
    shared: { ...original, linkCleanup: original.reserveSponsor },
  },
  {
    name: "a fallback that is the reserve sponsor's address",
    shared: {
      ...original,
      linkCleanupFallback: original.reserveSponsorAddress,
    },
  },
  {
    name: "a fallback the application already signs a channel with",
    shared: {
      ...original,
      linkCleanupFallback: addressOf(channelKeypair(original.channelRoot, 0)),
    },
  },
  {
    name: "a mistyped fallback address",
    shared: {
      ...original,
      linkCleanupFallback: Schema.decodeSync(AccountAddress)(
        `G${"A".repeat(55)}`,
      ),
    },
  },
])("refuses $name", ({ shared }) =>
  Effect.gen(function* () {
    const refused = yield* keysOf(shared).pipe(Effect.exit);

    expect(Exit.hasDies(refused)).toBe(true);
  }),
);

it.effect("the simulated payout partner outlives a fee payer rotation", () =>
  Effect.gen(function* () {
    const before = yield* keysOf(original);
    const after = yield* keysOf({ ...original, feePayer: Keypair.random() });

    expect(after.sandboxPartner.publicKey()).toBe(
      before.sandboxPartner.publicKey(),
    );
  }),
);

it("refuses to open the simulated payout partner on mainnet", async () => {
  await expect(
    openSandboxPartner(
      {
        address: original.reserveSponsorAddress,
        secret: original.reserveSponsor.secret(),
      },
      {
        address: original.feePayerAddress,
        secret: original.feePayer.secret(),
      },
      original.channelRoot.secret(),
      "mainnet",
    ),
  ).rejects.toBeInstanceOf(SimulationOffTestnet);
});
