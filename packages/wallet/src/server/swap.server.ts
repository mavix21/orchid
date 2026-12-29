import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as HttpClient from "effect/http/HttpClient";
import {
  type SwapOrder,
  PositiveAmount,
  Amount,
  type Asset,
  type UnsignedEnvelope,
} from "../contract";
import { stellarSwap } from "../stellar/swap.server";
import type { Holdings } from "./holdings.server";
import { checkRequest, isQualified } from "./swap-qualification.server";
import {
  swapMaximum,
  type SwapTerms,
  sameSwapTerms,
  swapMinimum,
  swapLifetime,
} from "../contract/swap";

interface Route {
  readonly path: ReadonlyArray<Asset>;
  readonly estimate: PositiveAmount;
  readonly build: (
    terms: SwapTerms,
    currentSequence: string,
  ) => UnsignedEnvelope;
}

export type SwapProvider = (
  request: SwapOrder,
) => Effect.Effect<Option.Option<Route>, Error, HttpClient.HttpClient>;

const Result = Data.taggedEnum<
  Data.TaggedEnum<{
    SwapUnavailable: {};
    NoSwapPath: {};
    SwapExpired: {};
    SwapMismatch: {};
    SwapDraft: { readonly envelope: UnsignedEnvelope };
  }>
>();

const seconds = Effect.map(Clock.currentTimeMillis, (now) =>
  Math.floor(now / 1000),
);

const quotedAmounts = (order: SwapOrder, estimate: PositiveAmount) =>
  "receive" in order
    ? { input: estimate, netOutput: order.receive, minimum: order.receive }
    : {
        input: order.input,
        netOutput: estimate,
        minimum: swapMinimum(estimate),
      };

const bind = (
  request: SwapOrder,
  route: Route,
  maxTime: number,
  amounts: ReturnType<typeof quotedAmounts>,
  maximumDebit: bigint,
) => {
  const { wallet, network, source, destination } = request;
  const maximum = swapMaximum(amounts.input);

  const terms: SwapTerms = Object.freeze({
    wallet,
    network,
    source,
    destination,
    ...("receive" in request
      ? {
          ...amounts,
          sendMax:
            maximum > maximumDebit
              ? PositiveAmount.make(maximumDebit)
              : maximum,
        }
      : amounts),
    route: crypto.randomUUID(),
    path: Object.freeze(route.path.map((hop) => Object.freeze({ ...hop }))),
    commission: Amount.make(0n),
    networkFeePaidByHolder: Amount.make(0n),
    maxTime,
  });

  const build = (reviewed: SwapTerms, currentSequence: string) =>
    Effect.gen(function* () {
      if (!sameSwapTerms(terms, reviewed)) return Result.SwapMismatch();

      if ((yield* seconds) >= maxTime) return Result.SwapExpired();

      const envelope = Option.liftThrowable(route.build)(
        terms,
        currentSequence,
      );

      return Option.isSome(envelope)
        ? Result.SwapDraft({ envelope: envelope.value })
        : Result.SwapUnavailable();
    });

  return { terms, build };
};

export const swapsWith =
  (provider: SwapProvider) => (holdings: Holdings, request: SwapOrder) =>
    Effect.gen(function* () {
      const input = Object.freeze({
        ...request,
        source: Object.freeze({ ...request.source }),
        destination: Object.freeze({ ...request.destination }),
      });

      const eligible = checkRequest(holdings, input);

      if (!("qualify" in eligible)) return eligible;

      const found = yield* provider(input).pipe(
        Effect.timeout("5 seconds"),
        Effect.option,
      );

      if (Option.isNone(found)) return Result.SwapUnavailable();

      if (Option.isNone(found.value)) return Result.NoSwapPath();

      const route = found.value.value;
      const maxTime = (yield* seconds) + swapLifetime;

      const amounts = quotedAmounts(input, route.estimate);
      const outcome = yield* eligible.qualify(amounts);

      if (!isQualified(outcome)) return outcome;

      const quote = bind(input, route, maxTime, amounts, outcome.maximumDebit);

      if ((yield* seconds) >= quote.terms.maxTime) return Result.SwapExpired();

      return new SwapQuoted(quote);
    });

class SwapQuoted extends Data.TaggedClass("SwapQuoted")<
  ReturnType<typeof bind>
> {}

export const quoteSwap = swapsWith(stellarSwap);
