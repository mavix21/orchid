import { xdr } from "@stellar/stellar-sdk";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as HttpClient from "effect/http/HttpClient";
import { type DisplayCurrency, DollarPrice } from "../contract";
import {
  type NetworkProfile,
  type NetworkSetting,
  type StellarProfile,
  networkProfiles,
} from "../contract/network-profile";
import { simulateView } from "./contract-view.server";
import { stellarRpc } from "./ledger.server";

export interface PriceOracle {
  readonly stellar: StellarProfile;
  readonly contract: string;
}

export interface PriceOracles {
  readonly lumen: PriceOracle;
  readonly currencies: PriceOracle;
}

export interface OraclePrice {
  readonly price: DollarPrice;
  readonly quotedAt: DateTime.Utc;
}

const exchangeOracles: Record<NetworkSetting, string> = {
  testnet: "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63",
  mainnet: "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN",
};

const mainnetFiatOracle: PriceOracle = {
  stellar: networkProfiles.mainnet.stellar,
  contract: "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC",
};

export const priceOraclesFor = ({
  setting,
  stellar,
}: NetworkProfile): PriceOracles => ({
  lumen: { stellar, contract: exchangeOracles[setting] },
  currencies: mainnetFiatOracle,
});

const reuseWindow = Duration.minutes(5);

const oracleTimeout = Duration.seconds(2);

interface IsolateReading {
  readonly readAt: number;
  readonly answer: Option.Option<OraclePrice>;
}

const isolateReadings = new Map<string, IsolateReading>();

const quoteOf = (value: xdr.ScVal): Option.Option<OraclePrice> => {
  if (value.type !== "scvMap") return Option.none();

  const fieldOf = (name: string) =>
    (value.map ?? []).find(
      ({ key }) => key.type === "scvSymbol" && key.sym.toString() === name,
    )?.val;

  const price = fieldOf("price");
  const timestamp = fieldOf("timestamp");

  if (price?.type !== "scvI128" || timestamp?.type !== "scvU64")
    return Option.none();

  return Option.all({
    price: Schema.decodeOption(DollarPrice)(
      (price.i128.hi * 2n ** 64n + price.i128.lo).toString(),
    ),
    quotedAt: DateTime.make(Number(timestamp.u64) * 1000),
  });
};

export const readOraclePrice = (
  client: HttpClient.HttpClient,
  { stellar, contract }: PriceOracle,
  symbol: "XLM" | "USDC" | "EURC" | DisplayCurrency,
) =>
  Effect.gen(function* () {
    const simulation = yield* simulateView(
      stellarRpc(client, stellar.rpcUrl, oracleTimeout),
      stellar,
      contract,
      "lastprice",
      xdr.ScVal.scvVec([
        xdr.ScVal.scvSymbol("Other"),
        xdr.ScVal.scvSymbol(symbol),
      ]),
    );

    if ("error" in simulation)
      return yield* Effect.fail(new Error(simulation.error));

    return quoteOf(xdr.ScVal.fromXDR(simulation.results[0].xdr, "base64"));
  });

export const lastOraclePrice = (
  client: HttpClient.HttpClient,
  { stellar, contract }: PriceOracle,
  symbol: "XLM" | DisplayCurrency,
): Effect.Effect<Option.Option<OraclePrice>> => {
  const reading = `${stellar.rpcUrl} ${contract} ${symbol}`;

  return Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const previous = isolateReadings.get(reading);

    if (previous && now - previous.readAt < Duration.toMillis(reuseWindow))
      return previous.answer;

    const answer = yield* readOraclePrice(
      client,
      { stellar, contract },
      symbol,
    );

    isolateReadings.set(reading, { readAt: now, answer });

    return answer;
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("Reflector price is unreadable", symbol, cause).pipe(
        Effect.as(
          Option.flatMap(
            Option.fromUndefinedOr(isolateReadings.get(reading)),
            ({ answer }) => answer,
          ),
        ),
      ),
    ),
  );
};
