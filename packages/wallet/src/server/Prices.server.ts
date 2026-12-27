import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import { type DisplayCurrency, DollarPrices } from "../contract";
import { networkProfile } from "../contract/network-profile";
import {
  type PriceOracles,
  lastOraclePrice,
  priceOraclesFor,
} from "../stellar/reflector.server";

const lumenPriceMaxAge = Duration.hours(1);

const currencyReadConcurrency = 3;

export class Prices extends Context.Service<
  Prices,
  { readonly current: Effect.Effect<DollarPrices> }
>()("@workspace/wallet/server/Prices") {
  static readonly layerFor = (oracles: PriceOracles) =>
    Layer.effect(
      Prices,
      Effect.gen(function* () {
        const client = yield* HttpClient.HttpClient;

        const priceOf = (currency: DisplayCurrency) =>
          lastOraclePrice(client, oracles.currencies, currency).pipe(
            Effect.map(Option.map(({ price }) => price)),
          );

        const current = Effect.gen(function* () {
          const { lumen, currencies } = yield* Effect.all(
            {
              lumen: lastOraclePrice(client, oracles.lumen, "XLM"),
              currencies: Effect.all(
                {
                  PEN: priceOf("PEN"),
                  BRL: priceOf("BRL"),
                  COP: priceOf("COP"),
                  MXN: priceOf("MXN"),
                  CLP: priceOf("CLP"),
                  ARS: priceOf("ARS"),
                },
                { concurrency: currencyReadConcurrency },
              ),
            },
            { concurrency: "unbounded" },
          );

          const now = yield* Clock.currentTimeMillis;

          return new DollarPrices({
            currencies,
            lumen: lumen.pipe(
              Option.map(({ price, quotedAt }) => ({
                price,
                validForMillis:
                  DateTime.toEpochMillis(quotedAt) +
                  Duration.toMillis(lumenPriceMaxAge) -
                  now,
              })),
              Option.filter(({ validForMillis }) => validForMillis >= 0),
            ),
          });
        });

        return Prices.of({ current });
      }),
    );

  static readonly layer = Prices.layerFor(priceOraclesFor(networkProfile));
}
