import { expect, it } from "vitest";

import { hourlyCloses } from "../src/portfolio/lumen-candles";

const now = Date.UTC(1970, 0, 1, 3, 30);
const first = [3600, 0.1, 0.4, 0.2, 0.3, 100];
const second = [7200, 0.1, 0.4, 0.3, 0.25, 80];

it("reads completed XLM closes in time order without the trading hour in progress", () => {
  const trading = [10800, 0.1, 0.4, 0.25, 0.35, 10];

  expect(hourlyCloses(JSON.stringify([trading, second, first]), now)).toEqual([
    0.3, 0.25,
  ]);
});

it.each([
  { name: "missing hour", rows: [[0, 0.1, 0.4, 0.3, 0.2, 110], second] },
  { name: "stale end", rows: [first] },
  { name: "nonpositive close", rows: [first, [7200, 0.1, 0.4, 0.3, 0, 80]] },
])("rejects price history with a $name", ({ rows }) => {
  expect(hourlyCloses(JSON.stringify(rows), now)).toEqual([]);
});
