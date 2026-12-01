import {
  type AssetId,
  type Asset,
  Amount,
  Balance,
  type Holding,
  baseAsset,
  parseAmount,
  precisionOf,
} from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { BoundWallet } from "./bound-wallet.server";
import { refused, unavailable } from "./refusal.server";

export const holding = Effect.gen(function* () {
  const wallet = yield* BoundWallet;
  const overview = yield* wallet.overview.pipe(unavailable);

  return yield* Match.value(overview).pipe(
    Match.tag("Holding", (held) => Effect.succeed(held)),
    Match.orElse(() => Effect.fail(refused("wallet_not_ready"))),
  );
});

export const heldAsset = (held: Holding, id: AssetId) => {
  const balance = held.balances.find((candidate) => candidate.asset.id === id);

  if (balance !== undefined) return Effect.succeed(balance);

  return id === baseAsset.id
    ? Effect.succeed(
        new Balance({
          asset: baseAsset,
          amount: Schema.decodeSync(Amount)("0"),
        }),
      )
    : Effect.fail(refused("asset_not_held"));
};

export const unitsOf = (asset: Asset, amount: string) =>
  Option.match(parseAmount(amount, precisionOf(asset)), {
    onNone: () => Effect.fail(refused("amount_invalid")),
    onSome: Effect.succeed,
  });
