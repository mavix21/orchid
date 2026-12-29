import { type SwapEffects, loadFromServer } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { noteLapse } from "./session-lapse";

const loaded = loadFromServer(() => import("./swaps-client"));

const withSwaps = <A>(use: (swaps: SwapEffects) => Effect.Effect<A>) =>
  loaded.pipe(
    Effect.flatMap(({ swapEffects }) => use(swapEffects)),
    Effect.catch((failure) => Effect.succeed(failure)),
    Effect.tap(noteLapse),
  );

export const swapEffects: SwapEffects = {
  outstanding: () =>
    loaded.pipe(
      Effect.flatMap(({ swapEffects }) => swapEffects.outstanding()),
      Effect.orElseSucceed(() => Option.none()),
    ),
  funds: () => withSwaps((swaps) => swaps.funds()),
  review: (intent) => withSwaps((swaps) => swaps.review(intent)),
  confirm: (shown, onFollowing) =>
    withSwaps((swaps) => swaps.confirm(shown, onFollowing)),
  follow: (route) => withSwaps((swaps) => swaps.follow(route)),
};
