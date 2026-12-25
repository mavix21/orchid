import * as Effect from "effect/Effect";
import type { WalletPort } from "../src/contract";
import { settleHash, world } from "./stellar-harness";

const settleLatest = () =>
  Effect.sync(() => {
    const sealed = world.submitted.at(-1);

    if (sealed) settleHash(sealed.hash);
  });

export const settlingOpenings = (wallet: WalletPort): WalletPort => ({
  ...wallet,
  enroll: (enrollment, approval) =>
    wallet.enroll(enrollment, approval).pipe(Effect.tap(settleLatest)),
});
