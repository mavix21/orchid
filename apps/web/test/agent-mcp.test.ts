import { RateLimited } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { RecipientView } from "../src/agent/operations/recipient-view.server";
import { RefusalReason } from "../src/agent/operations/refusal.server";
import { mcpByteLimit, servingMcp } from "../src/agent/mcp.server";
import type { BindConnectedApp } from "../src/agent/connected-app-wallet.server";
import { BoundWallet } from "../src/agent/operations/bound-wallet.server";
import { ana, holderAddress, sessionWallet } from "./agent-fixtures";

const revision = "2026-07-28";

const origin = "http://localhost";

const endpoint = `${origin}/api/mcp`;

const Answer = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.optional(
      Schema.Struct({
        content: Schema.Array(Schema.Struct({ text: Schema.String })),
        structuredContent: Schema.optional(Schema.Json),
      }),
    ),
    error: Schema.optional(Schema.Struct({ code: Schema.Number })),
  }),
);

const Listed = Schema.fromJsonString(
  Schema.Struct({
    result: Schema.Struct({
      tools: Schema.Array(Schema.Struct({ name: Schema.String })),
    }),
  }),
);

const Refused = Schema.fromJsonString(
  Schema.Struct({ _tag: Schema.Literal("Refusal"), reason: RefusalReason }),
);

const posted = (body: string, headers: Record<string, string> = {}) =>
  new Request(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": revision,
      ...headers,
    },
    body,
  });

const calling = (
  name: string,
  input: Record<string, Schema.Json>,
  headers: Record<string, string> = {},
) =>
  posted(
    JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name,
        arguments: input,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": revision,
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
    { "mcp-method": "tools/call", "mcp-name": name, ...headers },
  );

const checking = (recipient: string, headers: Record<string, string> = {}) =>
  calling("check_recipient", { recipient }, headers);

const withSession = () => sessionWallet();

const overLimit = () =>
  Layer.effect(BoundWallet, Effect.fail(new RateLimited()));

const allowed = () => [origin];

const servedFor = (bindWallet: BindConnectedApp) => (request: Request) =>
  servingMcp(bindWallet, allowed)(request, holderAddress);

const answerSession = servedFor(withSession);

const answered = async (response: Response) =>
  Schema.decodeSync(Answer)(await response.text());

it("answers a read tool", async () => {
  const { result } = await answered(await answerSession(checking("ana")));

  expect(result?.structuredContent).toEqual(
    RecipientView.members[0].make({
      username: ana.username,
      address: ana.address,
    }),
  );
});

it("passes a refusal to the client with its reason", async () => {
  const { result } = await answered(
    await answerSession(checking("not a recipient")),
  );

  expect(
    result?.content.map(({ text }) => Schema.decodeSync(Refused)(text).reason),
  ).toEqual(["invalid_address"]);
});

it("lists only the read and assess tools", async () => {
  const listed = await answerSession(
    posted(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {
          _meta: {
            "io.modelcontextprotocol/protocolVersion": revision,
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
      { "mcp-method": "tools/list" },
    ),
  );

  expect(
    Schema.decodeSync(Listed)(await listed.text())
      .result.tools.map(({ name }) => name)
      .sort(),
  ).toEqual([
    "assess_transfer",
    "check_recipient",
    "payment_links",
    "recent_activity",
    "wallet_overview",
  ]);
});

it.each<{
  name: string;
  answer: (request: Request) => Promise<Response>;
  request: Request;
  status: number;
}>([
  {
    name: "refuses a caller over its limit before reading the body",
    answer: servedFor(overLimit),
    request: posted("not a call"),
    status: 429,
  },
  {
    name: "refuses a method other than POST",
    answer: answerSession,
    request: new Request(endpoint, { method: "GET" }),
    status: 405,
  },
  {
    name: "refuses a page from another site before binding the wallet",
    answer: servedFor(overLimit),
    request: checking("ana", { origin: "https://elsewhere.example" }),
    status: 403,
  },
  {
    name: "admits a page from an allowed origin",
    answer: answerSession,
    request: checking("ana", { origin }),
    status: 200,
  },
  {
    name: "refuses a body over the cap whatever length it declares",
    answer: answerSession,
    request: posted("a".repeat(mcpByteLimit + 1), { "content-length": "10" }),
    status: 413,
  },
])("$name", async ({ answer, request, status }) => {
  const response = await answer(request);

  expect(response.status).toBe(status);
});
