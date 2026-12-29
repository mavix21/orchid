import { Database } from "@workspace/db";
import { and, eq, lte } from "drizzle-orm";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";

import { hourlyCloses } from "./lumen-candles";
import { priceHistory } from "./lumen-history-table.server";

const product = "XLM-USD";
const hour = 3_600_000;
const market = eq(priceHistory.product, product);

const fetchHistory = (now: number) =>
  Effect.tryPromise(async (signal) => {
    const response = await fetch(
      `https://api.exchange.coinbase.com/products/${product}/candles?granularity=3600`,
      {
        headers: { "User-Agent": "Orchid/1.0", Accept: "application/json" },
        signal,
      },
    );

    if (!response.ok) {
      await response.body?.cancel();

      return { status: response.status, closes: [] };
    }

    return {
      status: response.status,
      closes: hourlyCloses(await response.text(), now),
    };
  }).pipe(
    Effect.timeout("4 seconds"),
    Effect.flatMap(({ status, closes }) =>
      closes.length === 169
        ? Effect.succeed(closes)
        : Effect.logWarning("Coinbase XLM history unavailable", {
            status,
            reason:
              status === 429
                ? "rate limit"
                : status >= 400
                  ? "HTTP error"
                  : "invalid data",
          }).pipe(Effect.as([])),
    ),
    Effect.catch((error) =>
      Effect.logWarning("Coinbase XLM history unavailable", {
        reason: Cause.isTimeoutError(error) ? "timeout" : "network error",
      }).pipe(Effect.as([])),
    ),
  );

export const readLumenHistory = Effect.gen(function* () {
  const db = yield* Database;

  const stored = yield* db
    .select()
    .from(priceHistory)
    .where(market)
    .pipe(
      Effect.catch(() =>
        Effect.logWarning("Could not read XLM history").pipe(Effect.as(null)),
      ),
    );

  const now = Date.now();

  if (!stored) return yield* fetchHistory(now);

  const [cached] = stored;

  if (cached && cached.refreshAt > now) return cached.closes;

  const refreshAt = now + 60_000;

  const [claimed] = yield* db
    .insert(priceHistory)
    .values({ product, closes: [], refreshAt })
    .onConflictDoUpdate({
      target: priceHistory.product,
      set: { refreshAt },
      setWhere: lte(priceHistory.refreshAt, now),
    })
    .returning()
    .pipe(
      Effect.catch(() =>
        Effect.logWarning("Could not claim XLM history refresh").pipe(
          Effect.as([]),
        ),
      ),
    );

  if (!claimed) return cached?.closes ?? [];

  const closes = yield* fetchHistory(now);

  if (closes.length === 0) return claimed.closes;

  yield* db
    .update(priceHistory)
    .set({ closes, refreshAt: (Math.floor(now / hour) + 1) * hour })
    .where(and(market, eq(priceHistory.refreshAt, refreshAt)))
    .pipe(Effect.catch(() => Effect.logWarning("Could not save XLM history")));

  return closes;
});
