import * as Effect from "effect/Effect";
import { expect, it } from "vitest";

import { tokenPath } from "../src/connect/connect-paths";
import { dispatchingConnect } from "../src/connect/protocol-dispatch";
import {
  guardedProtocol,
  tokenByteLimit,
} from "../src/connect/protocol-guard.server";

const origin = "https://orchid.example";

const appPage = () =>
  new Response("app", {
    headers: [
      ["content-type", "text/html"],
      ["content-security-policy", "script-src 'self'"],
      ["set-cookie", "a=1"],
      ["set-cookie", "b=2"],
    ],
  });

const dispatched = (url: string) =>
  dispatchingConnect<undefined, undefined>(
    appPage,
    () => [origin],
    async () => ({
      answerProtocol: async (_request, target) => new Response(target),
    }),
  )(new Request(url), undefined, undefined);

it.each([
  ["the MCP endpoint", `${origin}/api/mcp`, "/api/mcp"],
  ["a path under the MCP endpoint", `${origin}/api/mcp/x`, "/api/mcp"],
  ["the token endpoint", `${origin}/oauth/token`, "/oauth/token"],
  [
    "a discovery document",
    `${origin}/.well-known/oauth-protected-resource/api/mcp`,
    "/.well-known/oauth-*",
  ],
  ["an ordinary page", `${origin}/home`, "app"],
  [
    "a double-slash path the app redirects first",
    `${origin}//oauth/authorize`,
    "app",
  ],
  ["a path that only starts like MCP", `${origin}/api/mcpx`, "app"],
  ["an origin OAuth does not serve", "https://other.example/api/mcp", "app"],
])("%s reaches its handler", async (_, url, body) => {
  const response = await dispatched(url);

  expect(await response.text()).toBe(body);
});

it("sends an authorization request to the consent page in the fragment", async () => {
  const response = await dispatched(`${origin}/OAuth/Authorize/?state=a%2Bb`);

  expect([response.status, response.headers.get("location")]).toEqual([
    303,
    `${origin}/connect#state=a%2Bb`,
  ]);
});

it.each([
  ["in another case with a trailing slash", "/CONNECT/"],
  ["with encoded letters", "/%63%4Fnnect"],
  ["with a trailing encoded space", "/connect%20"],
])(
  "forbids framing the consent page %s and keeps the app's policy and cookies",
  async (_, path) => {
    const { headers } = await dispatched(`${origin}${path}`);

    expect({
      policy: headers.get("content-security-policy"),
      frame: headers.get("x-frame-options"),
      referrer: headers.get("referrer-policy"),
      cookies: headers.getSetCookie(),
    }).toEqual({
      policy: "script-src 'self', frame-ancestors 'none'",
      frame: "DENY",
      referrer: "no-referrer",
      cookies: ["a=1", "b=2"],
    });
  },
);

const refusal = (
  request: Request,
  limit: () => Promise<{ success: boolean }>,
) =>
  Effect.runPromise(
    guardedProtocol(request, tokenPath, { limit }).pipe(
      Effect.match({ onFailure: (status) => status, onSuccess: () => 200 }),
    ),
  );

const tokenRequest = (body = "grant_type=authorization_code") =>
  new Request(`${origin}${tokenPath}`, { method: "POST", body });

it.each([
  {
    name: "refuses a token request when its limiter is unavailable",
    request: tokenRequest(),
    limit: () => Promise.reject(new Error("binding unavailable")),
    status: 503,
  },
  {
    name: "refuses a token request over its limit",
    request: tokenRequest(),
    limit: async () => ({ success: false }),
    status: 429,
  },
  {
    name: "refuses a token request over the body cap",
    request: tokenRequest("a".repeat(tokenByteLimit + 1)),
    limit: async () => ({ success: true }),
    status: 413,
  },
])("$name", async ({ request, limit, status }) => {
  expect(await refusal(request, limit)).toBe(status);
});
