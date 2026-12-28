import * as Clock from "effect/Clock";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Predicate from "effect/Predicate";
import * as Option from "effect/Option";
import type * as HttpClient from "effect/http/HttpClient";
import {
  type AccountAddress,
  Amount,
  PositiveAmount,
  type UnsignedEnvelope,
} from "../contract";
import { networkProfile } from "../contract/network-profile";
import { stellarSwap } from "../stellar/swap.server";
import type { Holdings } from "./holdings.server";
import { qualifySwap, type SwapQuote } from "./swap-qualification.server";

interface SwapRequest extends Omit<SwapQuote, "netOutput"> {
  readonly wallet: AccountAddress;
}

interface Terms extends SwapRequest, SwapQuote {
  readonly route: string;
  readonly minimum: PositiveAmount;
  readonly commission: Amount;
  readonly networkFeePaidByHolder: Amount;
  readonly expiresAt: number;
}

interface Route {
  readonly netOutput: PositiveAmount;
  readonly build: (terms: Terms, currentSequence: string) => UnsignedEnvelope;
}

export type SwapProvider = (
  request: SwapRequest,
) => Effect.Effect<Option.Option<Route>, Error, HttpClient.HttpClient>;

const Result = Data.taggedEnum<
  Data.TaggedEnum<{
    UnsupportedSwap: {};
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

const bind = (request: SwapRequest, route: Route, expiresAt: number) => {
  const terms: Terms = Object.freeze({
    ...request,
    route: crypto.randomUUID(),
    netOutput: route.netOutput,
    minimum: PositiveAmount.make((route.netOutput * 199n + 199n) / 200n),
    commission: Amount.make(0n),
    networkFeePaidByHolder: Amount.make(0n),
    expiresAt,
  });

  const build = (reviewed: Terms, currentSequence: string) =>
    Effect.gen(function* () {
      if (!Equal.equals(terms, reviewed)) return Result.SwapMismatch();

      if ((yield* seconds) >= expiresAt) return Result.SwapExpired();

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
  (provider: SwapProvider) => (holdings: Holdings, request: SwapRequest) =>
    Effect.gen(function* () {
      if (request.network !== networkProfile.setting)
        return Result.UnsupportedSwap();

      const input = Object.freeze({
        ...request,
        source: Object.freeze({ ...request.source }),
        destination: Object.freeze({ ...request.destination }),
      });

      const found = yield* provider(input).pipe(
        Effect.timeout("5 seconds"),
        Effect.option,
      );

      if (Option.isNone(found)) return Result.SwapUnavailable();

      if (Option.isNone(found.value)) return Result.NoSwapPath();

      const quote = bind(input, found.value.value, (yield* seconds) + 45);
      const outcome = yield* qualifySwap(holdings, quote.terms);

      if (!Predicate.isTagged(outcome, "SwapQualified")) return outcome;

      if ((yield* seconds) >= quote.terms.expiresAt)
        return Result.SwapExpired();

      return new SwapQuoted(quote);
    });

class SwapQuoted extends Data.TaggedClass("SwapQuoted")<
  ReturnType<typeof bind>
> {}

export const quoteSwap = swapsWith(stellarSwap);
