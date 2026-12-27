import { expect, it } from "@effect/vitest";
import {
  Address,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { DollarPrice, DollarPrices } from "../src/contract";
import { networkProfiles } from "../src/contract/network-profile";
import { Prices } from "../src/server/Prices.server";
import { priceOraclesFor } from "../src/stellar/reflector.server";
import { bodyText, httpClientAnswering, jsonResponse } from "./http-answering";
import { rpcError, rpcOk } from "./rpc-answering";

const start = Date.parse("2026-12-27T12:00:00Z");

const testnetExchangeOracle =
  "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";

const mainnetFiatOracle =
  "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC";

interface Quote {
  readonly price: bigint;
  readonly at: number;
}

const quoted = (price: bigint, at = start): Quote => ({ price, at });

const lumenView = `${testnetExchangeOracle} lastprice Other,XLM`;

const fiatView = (currency: string) =>
  `${mainnetFiatOracle} lastprice Other,${currency}`;

const published: ReadonlyMap<string, Quote> = new Map([
  [lumenView, quoted(11_434_863_229_929n)],
  [fiatView("PEN"), quoted(28_639_738_445_329n)],
  [fiatView("BRL"), quoted(17_701_678_307_789n)],
  [fiatView("COP"), quoted(29_387_822_274n)],
  [fiatView("MXN"), quoted(5_033_983_364_560n)],
  [fiatView("CLP"), quoted(98_664_026_171n)],
  [fiatView("ARS"), quoted(61_352_414_588n)],
]);

const SimulateCall = Schema.fromJsonString(
  Schema.Struct({
    method: Schema.Literal("simulateTransaction"),
    params: Schema.Struct({ transaction: Schema.String }),
  }),
);

const viewOf = (transaction: string, passphrase: string) => {
  const [operation] = TransactionBuilder.fromXDR(
    transaction,
    passphrase,
  ).operations;

  if (
    operation?.type !== "invokeHostFunction" ||
    !(operation.func instanceof xdr.HostFunctionInvokeContract)
  )
    throw new Error("Expected a contract view");

  const { contractAddress, functionName, args } = operation.func.invokeContract;

  return `${Address.fromScAddress(contractAddress).toString()} ${functionName.toString()} ${args.map((arg) => String(scValToNative(arg))).join(" ")}`;
};

const lastPriceXdr = (quote: Quote | undefined) =>
  (quote === undefined
    ? xdr.ScVal.scvVoid()
    : nativeToScVal(
        { price: quote.price, timestamp: BigInt(quote.at / 1000) },
        {
          type: {
            price: ["symbol", "i128"],
            timestamp: ["symbol", "u64"],
          },
        },
      )
  ).toXDR("base64");

const reflector = (name: string) => {
  const testnetUrl = `https://testnet.${name}.test`;
  const mainnetUrl = `https://mainnet.${name}.test`;
  let quotes = published;
  let reachable = true;

  const http = httpClientAnswering((request) =>
    Effect.sync(() => {
      if (!reachable) return jsonResponse(rpcError);

      const { params } = Schema.decodeSync(SimulateCall)(bodyText(request));

      const view = viewOf(
        params.transaction,
        request.url === mainnetUrl ? Networks.PUBLIC : Networks.TESTNET,
      );

      return jsonResponse(
        rpcOk({ results: [{ xdr: lastPriceXdr(quotes.get(view)) }] }),
      );
    }),
  );

  const { lumen, currencies } = priceOraclesFor(networkProfiles.testnet);

  const layer = Prices.layerFor({
    lumen: { ...lumen, stellar: { ...lumen.stellar, rpcUrl: testnetUrl } },
    currencies: {
      ...currencies,
      stellar: { ...currencies.stellar, rpcUrl: mainnetUrl },
    },
  }).pipe(Layer.provide(http));

  return {
    current: Prices.use((prices) => prices.current).pipe(Effect.provide(layer)),
    publish: (view: string, quote: Quote | undefined) => {
      const next = new Map(quotes);

      if (quote === undefined) next.delete(view);
      else next.set(view, quote);

      quotes = next;
    },
    goDown: () => {
      reachable = false;
    },
  };
};

const priced = (price: bigint) => Option.some(DollarPrice.make(price));

const publishedPrices = new DollarPrices({
  lumen: priced(11_434_863_229_929n),
  currencies: {
    PEN: priced(28_639_738_445_329n),
    BRL: priced(17_701_678_307_789n),
    COP: priced(29_387_822_274n),
    MXN: priced(5_033_983_364_560n),
    CLP: priced(98_664_026_171n),
    ARS: priced(61_352_414_588n),
  },
});

const atStart = TestClock.setTime(start);

it.effect("serves XLM and every display currency from Reflector", () =>
  Effect.gen(function* () {
    yield* atStart;

    expect(yield* reflector("published").current).toEqual(publishedPrices);
  }),
);

it.effect.each([
  {
    name: "a currency Reflector does not publish",
    view: fiatView("PEN"),
    quote: undefined,
    expected: new DollarPrices({
      ...publishedPrices,
      currencies: { ...publishedPrices.currencies, PEN: Option.none() },
    }),
  },
  {
    name: "a price of zero",
    view: fiatView("PEN"),
    quote: quoted(0n),
    expected: new DollarPrices({
      ...publishedPrices,
      currencies: { ...publishedPrices.currencies, PEN: Option.none() },
    }),
  },
  {
    name: "an XLM price older than an hour",
    view: lumenView,
    quote: quoted(11_434_863_229_929n, start - 3_601_000),
    expected: new DollarPrices({ ...publishedPrices, lumen: Option.none() }),
  },
])("leaves out only $name", ({ name, view, quote, expected }) =>
  Effect.gen(function* () {
    yield* atStart;

    const oracle = reflector(name.toLowerCase().replaceAll(" ", "-"));

    oracle.publish(view, quote);

    expect(yield* oracle.current).toEqual(expected);
  }),
);

it.effect("reuses prices briefly and drops XLM once it is an hour old", () =>
  Effect.gen(function* () {
    yield* atStart;

    const oracle = reflector("changing");
    const lumen = Effect.map(oracle.current, (prices) => prices.lumen);

    expect(yield* lumen).toEqual(priced(11_434_863_229_929n));

    oracle.publish(lumenView, quoted(12_000_000_000_000n, start + 300_000));
    yield* TestClock.adjust("1 minute");
    expect(yield* lumen).toEqual(priced(11_434_863_229_929n));

    yield* TestClock.adjust("4 minutes");
    expect(yield* lumen).toEqual(priced(12_000_000_000_000n));

    oracle.goDown();
    yield* TestClock.adjust("1 hour");
    expect(yield* lumen).toEqual(priced(12_000_000_000_000n));

    yield* TestClock.adjust("1 second");
    expect(yield* lumen).toEqual(Option.none());
  }),
);

it.effect("knows no prices when Reflector was never reached", () =>
  Effect.gen(function* () {
    yield* atStart;

    const oracle = reflector("down");

    oracle.goDown();

    const { lumen, currencies } = yield* oracle.current;

    expect([lumen, ...Object.values(currencies)]).toEqual(
      Array.from({ length: 7 }, () => Option.none()),
    );
  }),
);
