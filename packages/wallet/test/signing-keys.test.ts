import { expect, it } from "@effect/vitest";
import { Keypair } from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { WalletSettings } from "../src/server/settings.server";
import { channelKeypairs } from "../src/stellar/channel-pool.server";
import { sandboxPartnerKeypair } from "../src/stellar/sandbox-partner";
import { signingKeys } from "../src/stellar/signing-keys.server";

const keysOf = (sponsor: Keypair, feePayer: Keypair) =>
  signingKeys.pipe(
    Effect.provide(
      Layer.succeed(WalletSettings, {
        rpcUrl: "https://ledger.unused.test",
        reserveSponsorSecret: Redacted.make(sponsor.secret()),
        feePayerSecret: Redacted.make(feePayer.secret()),
        passkeyOrigins: [],
        humanCheckSecret: Redacted.make("unused"),
        sessionSecret: Redacted.make("unused"),
      }),
    ),
  );

const addressesOf = (keys: Effect.Success<typeof signingKeys>) => ({
  sponsor: keys.sponsor.publicKey(),
  feePayer: keys.feePayer.publicKey(),
  channels: keys.channels.map((channel) => channel.publicKey()),
  sandboxPartner: keys.sandboxPartner.publicKey(),
});

it.effect("keeps the derived keys while the secrets stay the same", () =>
  Effect.gen(function* () {
    const sponsor = Keypair.random();
    const feePayer = Keypair.random();

    expect(yield* keysOf(sponsor, feePayer)).toBe(
      yield* keysOf(sponsor, feePayer),
    );
  }),
);

const original = { sponsor: Keypair.random(), feePayer: Keypair.random() };

it.effect.each([
  {
    name: "reserve sponsor",
    rotated: { ...original, sponsor: Keypair.random() },
  },
  { name: "fee payer", rotated: { ...original, feePayer: Keypair.random() } },
])("signs with the new $name once its secret rotates", ({ rotated }) =>
  Effect.gen(function* () {
    yield* keysOf(original.sponsor, original.feePayer);

    const keys = yield* keysOf(rotated.sponsor, rotated.feePayer);

    expect(addressesOf(keys)).toEqual({
      sponsor: rotated.sponsor.publicKey(),
      feePayer: rotated.feePayer.publicKey(),
      channels: channelKeypairs(rotated.feePayer).map((channel) =>
        channel.publicKey(),
      ),
      sandboxPartner: sandboxPartnerKeypair(rotated.feePayer).publicKey(),
    });
  }),
);
