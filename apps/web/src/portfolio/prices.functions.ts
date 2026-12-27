import { createServerFn } from "@tanstack/react-start";
import {
  DollarPrices,
  WalletUnavailable,
  unknownDollarPrices,
} from "@workspace/wallet";
import { Prices } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { answerPrices, publicly } from "../server/wallet.server";
import { accepted, reach } from "@/wallet/reach";

const PricesCall = Schema.Struct({});

const pricesFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof PricesCall.Encoded>())
  .handler(({ data }) =>
    answerPrices(PricesCall, data, DollarPrices, () =>
      publicly(Prices.use((prices) => prices.current)),
    ),
  );

export const PrefetchedPrices = Schema.Union([DollarPrices, WalletUnavailable]);

export const isDollarPrices = Schema.is(DollarPrices);

const currentPrices = reach(DollarPrices, PricesCall, {}, pricesFn).pipe(
  Effect.catch(() => Effect.succeed(unknownDollarPrices)),
);

export const pricesOnDevice = (
  prefetched: Option.Option<{ readonly prices: typeof PrefetchedPrices.Type }>,
) =>
  Effect.runPromise(
    Option.match(prefetched, {
      onNone: () => currentPrices,
      onSome: ({ prices }) =>
        isDollarPrices(prices) ? Effect.succeed(prices) : currentPrices,
    }),
  );
