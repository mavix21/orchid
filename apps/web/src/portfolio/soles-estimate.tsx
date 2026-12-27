import type { Amount, DollarPrices } from "@workspace/wallet";
import * as Option from "effect/Option";

import { solesLabel } from "./exchange-rates";

export function SolesEstimate({
  dollars,
  prices,
}: {
  dollars: Amount;
  prices: DollarPrices;
}) {
  return Option.match(solesLabel(dollars, prices), {
    onNone: () => null,
    onSome: (soles) => (
      <p className="text-body text-muted-foreground">≈ {soles}</p>
    ),
  });
}
