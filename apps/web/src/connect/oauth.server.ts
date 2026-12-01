import { env } from "cloudflare:workers";
import { getRequestUrl } from "@tanstack/react-start/server";
import {
  OAuthProvider,
  type OAuthProviderOptions,
  getOAuthApi,
  insufficientScope,
} from "@cloudflare/workers-oauth-provider";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { answeredWith, mcpPath } from "@/agent/mcp.server";
import { answerGrantedMcp } from "@/agent/orchid-mcp.server";
import { bodyWithin } from "@/server/bounded-body.server";
import { servedOrigins } from "@/server/served-origins.server";

import { authorizePath, walletReadScope } from "./consent-terms";
import { grantedCallOf, readsWallet } from "./granted-call";

const minute = 60;

const day = 24 * 60 * minute;

const tokenPath = "/oauth/token";

const tokenByteLimit = 16_384;

const protocolOptions = (
  origin: string,
): Omit<OAuthProviderOptions, "defaultHandler"> => ({
  apiRoute: mcpPath,
  apiHandler: {
    fetch: (request, _env, context) =>
      Option.match(grantedCallOf(context), {
        onNone: () => Promise.resolve(answeredWith(403)),
        onSome: (call) =>
          readsWallet(call)
            ? answerGrantedMcp(request, call.props.address)
            : Promise.resolve(
                insufficientScope(
                  { ...call.auth, scope: [...call.auth.scope] },
                  [walletReadScope],
                ),
              ),
      }),
  },
  authorizeEndpoint: authorizePath,
  tokenEndpoint: tokenPath,
  scopesSupported: [walletReadScope],
  requiredScopes: [walletReadScope],
  accessTokenTTL: 15 * minute,
  refreshTokenTTL: 90 * day,
  refreshTokenIdleTTL: 30 * day,
  resourceMetadata: {
    resource: `${origin}${mcpPath}`,
    authorization_servers: [origin],
    resource_name: "Orchid",
  },
  clientIdMetadataDocumentEnabled: true,
  clientIdMetadataDocumentFallback: false,
});

const servesOrigin = (origin: string) => servedOrigins().includes(origin);

export const consentApi = (origin: string) =>
  servesOrigin(origin)
    ? Option.some(
        getOAuthApi(
          {
            ...protocolOptions(origin),
            defaultHandler: { fetch: () => answeredWith(404) },
          },
          env,
        ),
      )
    : Option.none();

export const requestedOAuth = Effect.suspend(() =>
  Effect.fromOption(consentApi(getRequestUrl().origin)),
).pipe(Effect.orDie);

const guardsProtocol = (path: string) =>
  path === tokenPath || path.startsWith("/.well-known/oauth-");

const admitsProtocolCall = (request: Request) =>
  Effect.tryPromise(() =>
    env.PUBLIC_RATE_LIMITER.limit({
      key: `oauth:${request.headers.get("cf-connecting-ip") ?? "unknown"}`,
    }),
  ).pipe(
    Effect.map((outcome) => outcome.success),
    Effect.catch(() =>
      Effect.logWarning("OAuth rate limiter unavailable").pipe(Effect.as(true)),
    ),
  );

const boundedToken = (request: Request) =>
  request.method === "POST"
    ? bodyWithin(request, tokenByteLimit).pipe(
        Effect.map(
          (body) =>
            new Request(request.url, {
              method: "POST",
              headers: request.headers,
              body,
            }),
        ),
      )
    : Effect.succeed(request);

const guarded = (request: Request, path: string) =>
  Effect.gen(function* () {
    if (!guardsProtocol(path)) return request;

    if (!(yield* admitsProtocolCall(request))) return yield* Effect.fail(429);

    return path === tokenPath ? yield* boundedToken(request) : request;
  });

const providers = new Map<string, OAuthProvider>();

export const authorizing = (
  serveApp: (request: Request) => Response | Promise<Response>,
) => {
  const providerFor = (origin: string) => {
    const known = providers.get(origin);

    if (known !== undefined) return known;

    const made = new OAuthProvider({
      ...protocolOptions(origin),
      defaultHandler: { fetch: serveApp },
    });

    providers.set(origin, made);

    return made;
  };

  return (request: Request, workerEnv: Env, context: ExecutionContext) => {
    const { origin, pathname } = new URL(request.url);

    if (!servesOrigin(origin)) return serveApp(request);

    return Effect.runPromise(
      guarded(request, pathname).pipe(
        Effect.flatMap((admitted) =>
          Effect.promise(() =>
            providerFor(origin).fetch(admitted, workerEnv, context),
          ),
        ),
        Effect.catch((status) => Effect.succeed(answeredWith(status))),
      ),
    );
  };
};
