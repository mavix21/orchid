import * as Effect from "effect/Effect";

import { hourlyCloses } from "./lumen-candles";

export const readLumenHistory = Effect.tryPromise(async (signal) => {
  const response = await fetch(
    "https://api.exchange.coinbase.com/products/XLM-USD/candles?granularity=3600",
    {
      headers: { "User-Agent": "Orchid/1.0", Accept: "application/json" },
      signal,
    },
  );

  return response.ok ? hourlyCloses(await response.text(), Date.now()) : [];
}).pipe(
  Effect.timeout("4 seconds"),
  Effect.orElseSucceed(() => []),
);
