import { Database } from "@workspace/db";
import * as Effect from "effect/Effect";
import { afterEach, expect, it, vi } from "vitest";
import { priceHistory } from "../src/portfolio/lumen-history-table.server";
import { readLumenHistory } from "../src/portfolio/lumen-history.server";
import { dbLayer } from "./test-database";

const run = <A, E>(program: Effect.Effect<A, E, Database>) =>
  Effect.runPromise(program.pipe(Effect.provide(dbLayer)));

const hour = 3_600_000;
const start = Date.UTC(2026, 0, 10);

const candles = (end: number, close: number) =>
  Array.from({ length: 169 }, (_, index) => [
    (end - (index + 1) * hour) / 1000,
    0.1,
    0.4,
    0.2,
    close,
    100,
  ]);

afterEach(() => {
  vi.restoreAllMocks();
});

it("keeps the last complete week through rate limits and short refreshes until recovery", async () => {
  await run(Database.use((db) => db.delete(priceHistory)));
  const clock = vi.spyOn(Date, "now").mockReturnValue(start);
  const upstream = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error());
  upstream.mockResolvedValueOnce(Response.json(candles(start, 0.2)));
  const week = await run(readLumenHistory);
  expect(week).toHaveLength(169);

  upstream.mockResolvedValueOnce(Response.json(candles(start, 0.4)));
  expect(await run(readLumenHistory)).toEqual(week);
  upstream.mockReset().mockRejectedValue(new Error());

  clock.mockReturnValue(start + hour);
  const limited = new Response("Public rate limit exceeded", { status: 429 });
  upstream.mockResolvedValueOnce(limited);
  expect(await run(readLumenHistory)).toEqual(week);
  expect(limited.bodyUsed).toBe(true);

  const latest = candles(start + hour, 0.3);
  upstream.mockResolvedValueOnce(Response.json(latest.slice(0, 25)));
  clock.mockReturnValue(start + hour + 60_000);
  expect(await run(readLumenHistory)).toEqual(week);

  upstream.mockImplementation(() => Promise.resolve(Response.json(latest)));
  expect(await run(readLumenHistory)).toEqual(week);
  clock.mockReturnValue(start + hour + 120_000);
  expect((await run(readLumenHistory)).at(-1)).toBe(0.3);
});
