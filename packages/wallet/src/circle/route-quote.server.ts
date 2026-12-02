import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import {
  type YieldRouteFault,
  YieldRouteIncomplete,
  YieldRouteUnreachable,
} from "../contract";
import type { YieldRouteProfile } from "../contract/network-profile";

const standardFinality = 2000;

const noRouteStatuses: ReadonlySet<number> = new Set([400, 404]);

const Quotes = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      finalityThreshold: Schema.Int,
      minimumFee: Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
    }),
  ),
);

const missingQuote = () => new YieldRouteIncomplete({ check: "route_quote" });

const unreachable = <E>(cause: E) =>
  Effect.logWarning("Route quote service unreachable", cause).pipe(
    Effect.andThen(Effect.fail(new YieldRouteUnreachable())),
  );

const quotedBetween = (
  client: HttpClient.HttpClient,
  url: string,
  deadline: Duration.Duration,
) =>
  Effect.gen(function* () {
    const { status, body } = yield* client.get(url).pipe(
      Effect.flatMap((response) =>
        Effect.map(response.text, (text) => ({
          status: response.status,
          body: text,
        })),
      ),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.timeout(deadline),
      Effect.catch(unreachable),
    );

    if (noRouteStatuses.has(status)) return yield* Effect.fail(missingQuote());

    if (status !== 200) return yield* unreachable(status);

    const quotes = yield* Schema.decodeEffect(Quotes)(body).pipe(
      Effect.mapError(missingQuote),
    );

    if (!quotes.some((quote) => quote.finalityThreshold === standardFinality))
      return yield* Effect.fail(missingQuote());
  });

export const verifyRouteQuotes = (
  client: HttpClient.HttpClient,
  { circleUrl, stellar, base }: YieldRouteProfile,
  deadline: Duration.Duration,
): Effect.Effect<void, YieldRouteFault> =>
  Effect.all(
    [
      [stellar.domain, base.domain],
      [base.domain, stellar.domain],
    ].map(([from, to]) =>
      quotedBetween(
        client,
        `${circleUrl}/v2/burn/USDC/fees/${from}/${to}`,
        deadline,
      ),
    ),
    { concurrency: "unbounded", discard: true },
  );
