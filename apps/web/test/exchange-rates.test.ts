import {
  Amount,
  Balance,
  DollarPrice,
  DollarPrices,
  baseAsset,
  nativeAsset,
  unknownDollarPrices,
} from "@workspace/wallet";
import * as Option from "effect/Option";
import { expect, it } from "vitest";

import {
  dollarsOf,
  estimatedTotal,
  solesLabel,
} from "../src/portfolio/exchange-rates";

const tenDollars = Balance.make({
  asset: baseAsset,
  amount: Amount.make(100_000_000n),
});

const hundredLumens = Balance.make({
  asset: nativeAsset,
  amount: Amount.make(1_000_000_000n),
});

const prices = new DollarPrices({
  lumen: Option.some(DollarPrice.make(11_434_863_229_929n)),
  currencies: {
    ...unknownDollarPrices.currencies,
    PEN: Option.some(DollarPrice.make(28_639_738_445_329n)),
  },
});

const estimates = (known: DollarPrices) => {
  const total = estimatedTotal([tenDollars, hundredLumens], known);

  return {
    lumens: dollarsOf(hundredLumens, known),
    total,
    soles: solesLabel(total, known),
  };
};

it("estimates XLM in dollars and the total in soles at the read prices", () => {
  expect(estimates(prices)).toEqual({
    lumens: Option.some(114_300_000n),
    total: 214_300_000n,
    soles: Option.some("S/ 74.83"),
  });
});

it("counts only USDC and shows no soles when their prices are unknown", () => {
  expect(estimates(unknownDollarPrices)).toEqual({
    lumens: Option.none(),
    total: 100_000_000n,
    soles: Option.none(),
  });
});
