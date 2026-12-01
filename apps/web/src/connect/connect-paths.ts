import { getNormalizedURL } from "@tanstack/react-router/ssr/server";
import * as Option from "effect/Option";

import { mcpPath } from "@/agent/mcp-path";

export const consentPath = "/connect";

export const authorizePath = "/oauth/authorize";

export const tokenPath = "/oauth/token";

const discoveryPrefix = "/.well-known/oauth-";

export const discoveryPaths = `${discoveryPrefix}*` as const;

export type ProtocolTarget =
  | typeof mcpPath
  | typeof tokenPath
  | typeof discoveryPaths;

export const pageAt = (url: URL) => {
  const { url: routed, handledProtocolRelativeURL } = getNormalizedURL(url);

  return handledProtocolRelativeURL
    ? url.pathname
    : routed.pathname.toLowerCase().replace(/\/+$/u, "");
};

export const protocolTargetOf = (
  pathname: string,
): Option.Option<ProtocolTarget> => {
  if (pathname === mcpPath || pathname.startsWith(`${mcpPath}/`))
    return Option.some(mcpPath);

  if (pathname === tokenPath) return Option.some(tokenPath);

  return pathname.startsWith(discoveryPrefix)
    ? Option.some(discoveryPaths)
    : Option.none();
};

export const connectTargetOf = (
  url: URL,
): Option.Option<ProtocolTarget | typeof authorizePath> =>
  pageAt(url) === authorizePath
    ? Option.some(authorizePath)
    : protocolTargetOf(url.pathname);
