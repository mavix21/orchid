import { env } from "cloudflare:workers";
import { getRequestUrl } from "@tanstack/react-start/server";
import {
  type OAuthProviderOptions,
  getOAuthApi,
} from "@cloudflare/workers-oauth-provider";
import * as Effect from "effect/Effect";

import { answeredWith } from "@/agent/http/status-answer";
import { mcpPath } from "@/agent/mcp-path";
import { servedOrigins } from "@/server/served-origins.server";

import { authorizePath, tokenPath } from "./connect-paths";
import { walletReadScope } from "./consent-terms";

const minute = 60;

const day = 24 * 60 * minute;

export const unserved = { fetch: () => answeredWith(404) };

export const oauthOptions = (
  origin: string,
): Omit<OAuthProviderOptions, "apiHandler"> => ({
  apiRoute: mcpPath,
  defaultHandler: unserved,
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

export const requestedOAuth = Effect.suspend(() => {
  const { origin } = getRequestUrl();

  return servedOrigins().includes(origin)
    ? Effect.succeed(
        getOAuthApi({ ...oauthOptions(origin), apiHandler: unserved }, env),
      )
    : Effect.die(new Error("OAuth requested from an origin it does not serve"));
});
