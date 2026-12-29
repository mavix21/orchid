import { env } from "cloudflare:workers";
import {
  getCookie,
  getRequestHeader,
  getRequestUrl,
  setCookie,
} from "@tanstack/react-start/server";
import { databaseLayer } from "@workspace/db";
import {
  AccountAddress,
  ServerFailure,
  SessionRequired,
} from "@workspace/wallet";
import {
  ClientAddress,
  FeeCeiling,
  PaymentRequests,
  PayoutPartner,
  Prices,
  Principal,
  RequestPayments,
  SessionCookie,
  type SessionGrant,
  SponsorshipBudget,
  SponsorshipLimits,
  StroopsPerOperation,
  Wallet,
  WalletSettings,
  YieldAccountSettings,
  YieldAccounts,
  YieldRoute,
  concealFailure,
  networkProfile,
  relayerSecretFrom,
} from "@workspace/wallet/server";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { rateLimitsLayer } from "./rate-limits.server";
import { servedOrigins } from "./served-origins.server";
import { workQueueLayer } from "./work-queue.server";

export const walletSettingsLayer = Layer.suspend(() =>
  Layer.mergeAll(
    Layer.succeed(
      SponsorshipLimits,
      Schema.decodeSync(SponsorshipBudget)({
        newSponsorship: env.NEW_SPONSORSHIP,
        daily: env.SPONSORSHIP_DAILY_LIMIT_STROOPS,
        outstanding: env.SPONSORSHIP_OUTSTANDING_LIMIT_STROOPS,
        redemptionFloor: env.SPONSORSHIP_REDEMPTION_FLOOR_STROOPS,
      }),
    ),
    Layer.succeed(
      FeeCeiling,
      Schema.decodeSync(StroopsPerOperation)(
        env.FEE_CEILING_STROOPS_PER_OPERATION,
      ),
    ),
    Layer.succeed(WalletSettings, {
      rpcUrl: networkProfile.stellar.rpcUrl,
      reserveSponsorAddress: Schema.decodeSync(AccountAddress)(
        env.RESERVE_SPONSOR_ADDRESS,
      ),
      reserveSponsorSecret: Redacted.make(env.RESERVE_SPONSOR_SECRET),
      feePayerAddress: Schema.decodeSync(AccountAddress)(env.FEE_PAYER_ADDRESS),
      feePayerSecret: Redacted.make(env.FEE_PAYER_SECRET),
      channelSecret: Redacted.make(env.CHANNEL_SECRET),
      linkCleanupSecret: Redacted.make(env.LINK_CLEANUP_SECRET),
      linkCleanupFallbackAddress: Schema.decodeSync(AccountAddress)(
        env.LINK_CLEANUP_FALLBACK_ADDRESS,
      ),
      passkeyOrigins: servedOrigins(),
      humanCheckSecret: Redacted.make(env.TURNSTILE_SECRET_KEY),
      sessionSecret: Redacted.make(env.SESSION_SECRET),
    }),
  ),
);

const payoutPartnerLayer = Layer.suspend(() =>
  Match.value(env.PAYOUT_PARTNER).pipe(
    Match.when("sandbox", () =>
      PayoutPartner.sandbox(Duration.seconds(8)).pipe(
        Layer.provide(walletSettingsLayer),
      ),
    ),
    Match.exhaustive,
  ),
);

const requestRateLimitsLayer = Layer.suspend(() =>
  rateLimitsLayer({
    principal: env.WALLET_RATE_LIMITER,
    client: env.PUBLIC_RATE_LIMITER,
  }),
);

export const requestDatabaseLayer = Layer.suspend(() =>
  databaseLayer(env.HYPERDRIVE),
);

export const requestWalletLayer = Layer.suspend(() =>
  Wallet.layer.pipe(
    Layer.provide(payoutPartnerLayer),
    Layer.provide(walletSettingsLayer),
    Layer.provide(requestDatabaseLayer),
    Layer.provide(workQueueLayer(env.WALLET_WORK)),
    Layer.provide(requestRateLimitsLayer),
    Layer.provide(FetchHttpClient.layer),
  ),
);

export const requestPrincipalLayer = Principal.layer.pipe(
  Layer.provide(walletSettingsLayer),
  Layer.provide(requestDatabaseLayer),
  Layer.provide(requestRateLimitsLayer),
);

const requestPaymentRequestsLayer = PaymentRequests.layer.pipe(
  Layer.provide(walletSettingsLayer),
  Layer.provide(requestDatabaseLayer),
  Layer.provide(requestRateLimitsLayer),
);

const requestRequestPaymentsLayer = Layer.suspend(() =>
  RequestPayments.layer.pipe(
    Layer.provide(payoutPartnerLayer),
    Layer.provide(walletSettingsLayer),
    Layer.provide(requestDatabaseLayer),
    Layer.provide(workQueueLayer(env.WALLET_WORK)),
    Layer.provide(requestRateLimitsLayer),
    Layer.provide(FetchHttpClient.layer),
  ),
);

const requestYieldRouteLayer = YieldRoute.layer.pipe(
  Layer.provide(walletSettingsLayer),
  Layer.provide(FetchHttpClient.layer),
);

const requestPricesLayer = Prices.layer.pipe(
  Layer.provide(FetchHttpClient.layer),
);

const requestYieldAccountsLayer = Layer.suspend(() =>
  YieldAccounts.layer.pipe(
    Layer.provide(walletSettingsLayer),
    Layer.provide(
      Layer.succeed(YieldAccountSettings, {
        relayerSecret: relayerSecretFrom(env.BASE_RELAYER_SECRET),
      }),
    ),
    Layer.provide(FetchHttpClient.layer),
  ),
);

const concealedWith =
  <S, LE>(layer: Layer.Layer<S, LE>) =>
  <A, E>(program: Effect.Effect<A, E, S>) =>
    program.pipe(Effect.provide(layer), Effect.catchCause(concealFailure));

export function runWallet<A>(
  program: Effect.Effect<A, ServerFailure, Wallet>,
): Promise<A> {
  return Effect.runPromise(concealedWith(requestWalletLayer)(program));
}

const sessionCookieFor = (url: URL) =>
  url.protocol === "https:"
    ? ({ name: "__Host-orchid-session", secure: true } as const)
    : ({ name: "orchid-session", secure: false } as const);

export const requestSessionLayer = Layer.suspend(() =>
  Layer.mergeAll(
    Layer.succeed(
      SessionCookie,
      Option.fromNullishOr(getCookie(sessionCookieFor(getRequestUrl()).name)),
    ),
    Layer.succeed(
      ClientAddress,
      Option.fromNullishOr(getRequestHeader("cf-connecting-ip")),
    ),
  ),
);

const grantCookie = (grant: SessionGrant, now: number) => {
  const { name, secure } = sessionCookieFor(getRequestUrl());

  setCookie(name, grant.token, {
    httpOnly: true,
    secure,
    sameSite: "strict",
    path: "/",
    maxAge: Math.max(0, Math.floor((grant.expiresAt - now) / 1000)),
  });
};

export const answeringWith = <S, LE>(layer: Layer.Layer<S | Principal, LE>) => {
  const concealed = concealedWith(layer);

  const answered = <A, I, E>(
    step: Schema.Codec<A, I>,
    program: Effect.Effect<A, E, S | Principal>,
  ) =>
    concealed(
      program.pipe(
        Effect.flatMap(Schema.encodeEffect(step)),
        Effect.tap(() => grantIssuedSession),
      ),
    ).pipe(Effect.result);

  return async <C, D, A, I, E>(
    call: Schema.Codec<C, D>,
    data: D,
    step: Schema.Codec<A, I>,
    program: (decoded: C) => Effect.Effect<A, E, S | Principal>,
  ): Promise<I | typeof ServerFailure.Encoded> => {
    const outcome = await Effect.runPromise(
      answered(
        step,
        Schema.decodeEffect(call)(data).pipe(Effect.flatMap(program)),
      ).pipe(Effect.provide(requestSessionLayer)),
    );

    return Result.match(outcome, {
      onFailure: (failure) => Schema.encodeSync(ServerFailure)(failure),
      onSuccess: (encoded) => encoded,
    });
  };
};

export const answerSession = answeringWith(requestPrincipalLayer);

export const answerWallet = answeringWith(requestWalletLayer);

export const answerPaymentRequests = answeringWith(requestPaymentRequestsLayer);

export const answerRequestPayments = answeringWith(requestRequestPaymentsLayer);

export const answerHome = answeringWith(
  Layer.merge(requestRequestPaymentsLayer, requestPricesLayer),
);

export const answerPrices = answeringWith(
  Layer.merge(requestPricesLayer, requestPrincipalLayer),
);

export const answerLumenHistory = answeringWith(
  Layer.merge(requestPrincipalLayer, requestDatabaseLayer),
);

export const answerYieldRoute = answeringWith(
  Layer.merge(requestYieldRouteLayer, requestPrincipalLayer),
);

export const answerYieldAccounts = answeringWith(
  Layer.merge(requestYieldAccountsLayer, requestPrincipalLayer),
);

export const speakingFor = <A, E, R>(
  address: AccountAddress,
  program: Effect.Effect<A, E, R>,
) =>
  Principal.use((principal) => principal.speaksFor(address)).pipe(
    Effect.andThen(program),
  );

export const speakingForSession = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Principal.use((principal) => principal.sessionAddress).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.fail(new SessionRequired()),
        onSome: (address) => speakingFor(address, program),
      }),
    ),
  );

export const settled = <A, E, R>(read: Effect.Effect<A, E, R>) =>
  read.pipe(
    Effect.catchCause(concealFailure),
    Effect.result,
    Effect.map(Result.merge),
  );

export const publicly = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Principal.use((principal) => principal.admitsPublicCall).pipe(
    Effect.andThen(program),
  );

export const grantIssuedSession = Effect.gen(function* () {
  const grant = yield* Principal.use((principal) => principal.issued);
  const now = yield* Clock.currentTimeMillis;

  if (Option.isSome(grant))
    yield* Effect.sync(() => grantCookie(grant.value, now));
});
