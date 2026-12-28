import { Keypair, hash } from "@stellar/stellar-sdk";

export const sandboxPartnerKeypair = (root: Keypair) =>
  Keypair.fromRawEd25519Seed(
    hash(
      Buffer.concat([
        root.rawSecretKey(),
        Buffer.from("orchid sandbox payout partner"),
      ]),
    ),
  );
