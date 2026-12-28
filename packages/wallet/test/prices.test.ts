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
import {
  qualifySwap,
  swapQualificationFor,
  type SwapQuote,
} from "../src/server/swap-qualification.server";
import { assetFromColumns } from "../src/record-network";
import { euro, euroLine } from "./euro-fixtures";
import { holdingsFor } from "./ledger-world";
import { randomAddress } from "./test-keys";
import {
  Amount,
  PositiveAmount,
  nativeAsset,
  baseAsset,
  DollarPrice,
  DollarPrices,
} from "../src/contract";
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

const reflector = (
  name: string,
  testnetUrl = `https://testnet.${name}.test`,
) => {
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
    http,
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

const lumenPriced = (price: bigint, validForMillis: number) =>
  Option.some({ price: DollarPrice.make(price), validForMillis });

const publishedPrices = new DollarPrices({
  lumen: lumenPriced(11_434_863_229_929n, 3_600_000),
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

    expect(yield* oracle.current).toEqual(publishedPrices);

    oracle.publish(lumenView, quoted(12_000_000_000_000n, start + 300_000));
    yield* TestClock.adjust("1 minute");
    expect(yield* lumen).toEqual(lumenPriced(11_434_863_229_929n, 3_540_000));

    yield* TestClock.adjust("4 minutes");
    expect(yield* lumen).toEqual(lumenPriced(12_000_000_000_000n, 3_600_000));

    oracle.goDown();
    yield* TestClock.adjust("1 hour");
    expect(yield* lumen).toEqual(lumenPriced(12_000_000_000_000n, 0));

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

const usdcView = `${testnetExchangeOracle} lastprice Other,USDC`;
const amount = PositiveAmount.make;
const dollars = { ...euroLine("100000000"), asset: baseAsset };

const holdings = holdingsFor(randomAddress(), {
  nativeTotal: Amount.make(100_000_000n),
  lines: [dollars],
  native: Amount.make(100_000_000n),
});

const swap: SwapQuote = {
  network: "testnet",
  source: baseAsset,
  destination: nativeAsset,
  input: amount(10_000_000n),
  netOutput: amount(49_000_000n),
};

const market = () => {
  const oracle = reflector("swaps", networkProfiles.testnet.stellar.rpcUrl);
  oracle.publish(usdcView, quoted(99_000_000_000_000n));
  oracle.publish(lumenView, quoted(19_800_000_000_000n));

  return oracle;
};

it.effect.each([
  { output: 48_999_999n, result: "PoorStartingPrice" },
  { output: 49_000_000n, result: "SwapQualified" },
  { output: 49_000_001n, result: "SwapQualified" },
])(
  "checks $output net units against 98% with no XLM balance",
  ({ output, result }) =>
    Effect.gen(function* () {
      yield* atStart;

      const outcome = yield* qualifySwap(
        { ...holdings, nativeTotal: Amount.make(0n), native: Amount.make(0n) },
        { ...swap, netOutput: amount(output) },
      ).pipe(Effect.provide(market().http));

      expect(outcome._tag).toBe(result);
    }),
);

it.effect(
  "does not truncate fractional fair proceeds when selling XLM into an empty line",
  () =>
    Effect.gen(function* () {
      yield* atStart;

      const wallet = {
        ...holdings,
        lines: [{ ...euroLine("0"), asset: baseAsset }],
      };

      const sell = (input: bigint) =>
        qualifySwap(wallet, {
          ...swap,
          source: nativeAsset,
          destination: baseAsset,
          input: amount(input),
          netOutput: amount(9_800_000n),
        }).pipe(Effect.provide(market().http));

      expect((yield* sell(50_000_000n))._tag).toBe("SwapQualified");
      expect((yield* sell(50_000_001n))._tag).toBe("PoorStartingPrice");
    }),
);

const otherUsdc = assetFromColumns({
  code: "USDC",
  issuer: networkProfiles.mainnet.stellar.usdcIssuer,
});

const reverse = { source: nativeAsset, destination: baseAsset };

it.effect.each([
  {
    name: "same asset",
    terms: { destination: baseAsset },
    wallet: holdings,
    result: "UnsupportedSwap",
  },
  {
    name: "different network",
    terms: { network: networkProfiles.mainnet.setting },
    wallet: holdings,
    result: "UnsupportedSwap",
  },
  {
    name: "another issuer with the same code",
    terms: { source: otherUsdc },
    wallet: { ...holdings, lines: [{ ...dollars, asset: otherUsdc }] },
    result: "UnsupportedSwap",
  },
  {
    name: "over the asset maximum",
    terms: { netOutput: amount(9223372036854775808n) },
    wallet: holdings,
    result: "UnsupportedSwap",
  },
  {
    name: "selling liabilities",
    terms: {},
    wallet: {
      ...holdings,
      lines: [{ ...dollars, spendable: Amount.make(9_999_999n) }],
    },
    result: "InsufficientFunds",
  },
  {
    name: "unauthorized source",
    terms: {},
    wallet: { ...holdings, lines: [{ ...dollars, authorized: false }] },
    result: "InsufficientFunds",
  },
  {
    name: "native buying liabilities",
    terms: {},
    wallet: { ...holdings, nativeCapacity: Amount.make(48_999_999n) },
    result: "CannotReceive",
  },
  {
    name: "unavailable reserves",
    terms: reverse,
    wallet: {
      ...holdings,
      nativeTotal: Amount.make(20_000_000n),
      native: Amount.make(9_999_999n),
    },
    result: "InsufficientFunds",
  },
  {
    name: "missing destination line",
    terms: reverse,
    wallet: { ...holdings, lines: [] },
    result: "CannotReceive",
  },
  {
    name: "unauthorized destination",
    terms: reverse,
    wallet: { ...holdings, lines: [{ ...dollars, authorized: false }] },
    result: "CannotReceive",
  },
  {
    name: "limited trustline capacity",
    terms: reverse,
    wallet: {
      ...holdings,
      lines: [{ ...dollars, capacity: Amount.make(48_999_999n) }],
    },
    result: "CannotReceive",
  },
])("refuses $name", ({ terms, wallet, result }) =>
  Effect.gen(function* () {
    yield* atStart;

    const outcome = yield* qualifySwap(wallet, { ...swap, ...terms }).pipe(
      Effect.provide(market().http),
    );

    expect(outcome._tag).toBe(result);
  }),
);

it.effect.each([
  { name: "missing", view: usdcView, quote: undefined },
  { name: "negative", view: lumenView, quote: quoted(-1n) },
  {
    name: "future",
    view: usdcView,
    quote: quoted(99_000_000_000_000n, start + 1000),
  },
  {
    name: "stale",
    view: lumenView,
    quote: quoted(19_800_000_000_000n, start - 601_000),
  },
])("blocks a $name reference on either side", ({ view, quote }) =>
  Effect.gen(function* () {
    yield* atStart;
    const oracle = market();
    oracle.publish(view, quote);

    const outcome = yield* qualifySwap(holdings, swap).pipe(
      Effect.provide(oracle.http),
    );

    expect(outcome._tag).toBe("ReferenceUnavailable");
  }),
);

it.effect("refuses an outage even with a fresh display estimate", () =>
  Effect.gen(function* () {
    yield* atStart;
    const oracle = market();
    expect((yield* oracle.current).lumen).toEqual(
      lumenPriced(19_800_000_000_000n, 3_600_000),
    );
    const check = qualifySwap(holdings, swap).pipe(Effect.provide(oracle.http));
    expect((yield* check)._tag).toBe("SwapQualified");
    oracle.goDown();
    expect((yield* check)._tag).toBe("ReferenceUnavailable");
  }),
);

it.effect(
  "requires independent coverage for a third issued asset on mainnet",
  () =>
    Effect.gen(function* () {
      yield* atStart;
      const oracle = market();

      const mainnet =
        "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN";

      const check = swapQualificationFor("mainnet", [
        { asset: otherUsdc, symbol: "USDC" },
        { asset: euro, symbol: "EURC" },
      ])(
        {
          ...holdings,
          lines: [{ ...dollars, asset: otherUsdc }, euroLine("0")],
        },
        {
          ...swap,
          network: "mainnet",
          source: otherUsdc,
          destination: euro,
          netOutput: amount(8_000_000n),
        },
      ).pipe(Effect.provide(oracle.http));

      oracle.publish(
        `${mainnet} lastprice Other,USDC`,
        quoted(100_000_000_000_000n),
      );
      expect((yield* check)._tag).toBe("ReferenceUnavailable");
      oracle.publish(
        `${mainnet} lastprice Other,EURC`,
        quoted(125_000_000_000_000n),
      );
      expect((yield* check)._tag).toBe("SwapQualified");
      yield* TestClock.adjust("10 minutes");
      expect((yield* check)._tag).toBe("SwapQualified");
      yield* TestClock.adjust("1 milli");
      expect((yield* check)._tag).toBe("ReferenceUnavailable");
    }),
);
