import * as Data from "effect/Data";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as HttpClient from "effect/http/HttpClient";
import {
  type SwapBalance,
  type SwapQuote,
  baseAsset,
  type Asset,
  type SwapOrder,
  nativeAsset,
  precisionOf,
  sameAsset,
} from "../contract";
import {
  type NetworkSetting,
  networkProfile,
  networkProfiles,
} from "../contract/network-profile";
import { priceOraclesFor, readOraclePrice } from "../stellar/reflector.server";
import type { Holdings } from "./holdings.server";

type Qualification = Data.TaggedEnum<{
  UnsupportedSwap: {};
  InsufficientFunds: {};
  CannotReceive: {};
  ReferenceUnavailable: {};
  PoorStartingPrice: {};
  SwapQualified: { readonly maximumDebit: bigint };
}>;

const Qualification = Data.taggedEnum<Qualification>();

export const isQualified = Qualification.$is("SwapQualified");

const updateInterval = Duration.minutes(5);
const maximumAge = 2 * Duration.toMillis(updateInterval);

const limits = (holdings: Holdings, asset: Asset) =>
  sameAsset(asset, nativeAsset)
    ? { spendable: holdings.native, capacity: holdings.nativeCapacity }
    : holdings.lines.find(
        (line) => line.authorized && sameAsset(line.asset, asset),
      );

export const swapQualificationFor = (
  network: NetworkSetting,
  supported: ReadonlyArray<{
    readonly asset: Asset;
    readonly symbol: "XLM" | "USDC" | "EURC";
  }>,
) => {
  const oracle = priceOraclesFor(networkProfiles[network]).lumen;

  const symbolFor = (asset: Asset) =>
    supported.find((feed) => sameAsset(feed.asset, asset))?.symbol;

  const checkRequest = (holdings: Holdings, quote: SwapOrder | SwapQuote) => {
    const { source, destination } = quote;
    const requested = "receive" in quote ? quote.receive : undefined;
    const from = symbolFor(source);
    const to = symbolFor(destination);
    const sourcePrecision = precisionOf(source);
    const destinationPrecision = precisionOf(destination);

    if (
      quote.network !== network ||
      !from ||
      !to ||
      sameAsset(source, destination) ||
      ("input" in quote
        ? quote.input > sourcePrecision.maximum
        : quote.receive > destinationPrecision.maximum)
    )
      return Qualification.UnsupportedSwap();

    const spendable = limits(holdings, source)?.spendable ?? 0n;

    if (("input" in quote ? quote.input : 1n) > spendable)
      return Qualification.InsufficientFunds();

    const capacity = limits(holdings, destination)?.capacity ?? 0n;

    if (capacity < (requested ?? 1n)) return Qualification.CannotReceive();

    const qualify = ({
      input,
      netOutput,
      sendMax,
    }: Pick<SwapQuote, "input" | "netOutput" | "sendMax">) =>
      Effect.gen(function* () {
        const debit = sendMax ?? input;

        if (debit > spendable || input > spendable)
          return Qualification.InsufficientFunds();

        if (
          debit > sourcePrecision.maximum ||
          netOutput > destinationPrecision.maximum
        )
          return Qualification.UnsupportedSwap();

        if (netOutput > capacity) return Qualification.CannotReceive();

        const client = yield* HttpClient.HttpClient;

        const prices = yield* Effect.all(
          [
            readOraclePrice(client, oracle, from),
            readOraclePrice(client, oracle, to),
          ],
          { concurrency: "unbounded" },
        ).pipe(
          Effect.map(Option.all),
          Effect.catchCause(() => Effect.succeed(Option.none())),
        );

        const now = yield* Clock.currentTimeMillis;

        if (
          Option.isNone(prices) ||
          prices.value.some(({ quotedAt }) => {
            const age = now - DateTime.toEpochMillis(quotedAt);

            return age < 0 || age > maximumAge;
          })
        )
          return Qualification.ReferenceUnavailable();

        const [sold, bought] = prices.value;

        const costPerUnit =
          sold.price * 10n ** BigInt(destinationPrecision.decimals);

        const offered =
          netOutput * bought.price * 10n ** BigInt(sourcePrecision.decimals);

        const priceLimit = (offered * 100n) / (costPerUnit * 98n);

        if (input > priceLimit || debit > priceLimit)
          return Qualification.PoorStartingPrice();

        return Qualification.SwapQualified({
          maximumDebit: priceLimit < spendable ? priceLimit : spendable,
        });
      });

    return { qualify };
  };

  const qualifySwap = (
    holdings: Holdings,
    quote: SwapQuote,
  ): Effect.Effect<Qualification, never, HttpClient.HttpClient> => {
    const request = checkRequest(holdings, quote);

    return "qualify" in request
      ? request.qualify(quote)
      : Effect.succeed(request);
  };

  const spendableFunds = (holdings: Holdings): ReadonlyArray<SwapBalance> =>
    supported.flatMap(({ asset }) => {
      const limit = limits(holdings, asset);

      return limit ? [{ asset, spendable: limit.spendable }] : [];
    });

  return { checkRequest, qualifySwap, spendableFunds };
};

export const { checkRequest, qualifySwap, spendableFunds } =
  swapQualificationFor(networkProfile.setting, [
    { asset: nativeAsset, symbol: "XLM" },
    { asset: baseAsset, symbol: "USDC" },
  ]);
