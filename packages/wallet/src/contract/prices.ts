import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const dollarPriceScale = 10n ** 14n;

export const DollarPrice = Schema.BigIntFromString.check(
  Schema.isGreaterThanBigInt(0n),
).pipe(Schema.brand("DollarPrice"));

export type DollarPrice = typeof DollarPrice.Type;

const KnownDollarPrice = Schema.OptionFromNullOr(DollarPrice);

export const LumenPrice = Schema.Struct({
  price: DollarPrice,
  validForMillis: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

export type LumenPrice = typeof LumenPrice.Type;

export class DollarPrices extends Schema.TaggedClass<DollarPrices>()(
  "DollarPrices",
  {
    lumen: Schema.OptionFromNullOr(LumenPrice),
    currencies: Schema.Struct({
      PEN: KnownDollarPrice,
      BRL: KnownDollarPrice,
      COP: KnownDollarPrice,
      MXN: KnownDollarPrice,
      CLP: KnownDollarPrice,
      ARS: KnownDollarPrice,
    }),
  },
) {}

export type DisplayCurrency = keyof DollarPrices["currencies"];

export const unknownDollarPrices = new DollarPrices({
  lumen: Option.none(),
  currencies: {
    PEN: Option.none(),
    BRL: Option.none(),
    COP: Option.none(),
    MXN: Option.none(),
    CLP: Option.none(),
    ARS: Option.none(),
  },
});
