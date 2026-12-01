import { expect, it } from "vitest";

import { fetchInvocation } from "../src/server/invocation-log.server";

const serverFnBase = "/_serverFn/";

const builtServerFnId =
  "6419c117a0c14eb475014057292df803d3133b6794f5278d24aa1bd2021bee61";

const serverFnIds = new Set([builtServerFnId]);

const address = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

it.each([
  [
    "a server function call",
    `/_serverFn/${builtServerFnId}?payload=secret`,
    { kind: "server-fn", target: builtServerFnId },
  ],
  [
    "a hex token that no built server function has",
    `/_serverFn/${"0".repeat(64)}`,
    { kind: "server-fn", target: "unknown" },
  ],
  [
    "a send page for an issued asset",
    `/send/USDC:${address}`,
    { kind: "document", target: "/send/$asset" },
  ],
  [
    "a page in another case with a trailing slash",
    "/PAY/pr_0123456789/",
    { kind: "document", target: "/pay/$id" },
  ],
  [
    "the assistant endpoint",
    "/api/agent",
    { kind: "server-route", target: "/api/agent" },
  ],
  [
    "an OAuth discovery document",
    `/.well-known/oauth-protected-resource/${address}`,
    { kind: "server-route", target: "/.well-known/oauth-*" },
  ],
  [
    "a path no route serves",
    `/wp-login.php/${address}`,
    { kind: "document", target: "unknown" },
  ],
])("%s is labelled without its identifiers", (_, path, invocation) => {
  expect(
    fetchInvocation(
      new URL(path, "https://orchid.test"),
      serverFnBase,
      serverFnIds,
    ),
  ).toStrictEqual(invocation);
});
