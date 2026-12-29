import { createServerFn } from "@tanstack/react-start";

import { hourlyCloses } from "./lumen-candles";

export const lumenHistory = createServerFn({ method: "GET" }).handler(
  async () => {
    const response = await fetch(
      "https://api.exchange.coinbase.com/products/XLM-USD/candles?granularity=3600",
      { signal: AbortSignal.timeout(4000) },
    );

    return response.ok ? hourlyCloses(await response.text(), Date.now()) : [];
  },
);
