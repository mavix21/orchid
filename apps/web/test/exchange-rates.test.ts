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

const lumen = Option.some({
  price: DollarPrice.make(11_434_863_229_929n),
  validForMillis: 60_000,
});

const PEN = Option.some(DollarPrice.make(28_639_738_445_329n));

it.each([
  {
    name: "both prices known",
    known: { lumen, PEN },
    lumens: Option.some(114_300_000n),
    total: 214_300_000n,
    soles: Option.some("S/ 74.83"),
  },
  {
    name: "no XLM price",
    known: { lumen: Option.none(), PEN },
    lumens: Option.none(),
    total: 100_000_000n,
    soles: Option.some("S/ 34.92"),
  },
  {
    name: "no soles price",
    known: { lumen, PEN: Option.none() },
    lumens: Option.some(114_300_000n),
    total: 214_300_000n,
    soles: Option.none(),
  },
])(
  "estimates 10 USDC and 100 XLM with $name",
  ({ known, lumens, total, soles }) => {
    const prices = new DollarPrices({
      lumen: known.lumen,
      currencies: { ...unknownDollarPrices.currencies, PEN: known.PEN },
    });

    const estimated = estimatedTotal([tenDollars, hundredLumens], prices);

    expect({
      lumens: dollarsOf(hundredLumens, prices),
      total: estimated,
      soles: solesLabel(estimated, prices),
    }).toEqual({ lumens, total, soles });
  },
);
