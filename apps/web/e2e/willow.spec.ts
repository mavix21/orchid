import { expect, test } from "@playwright/test";
import { fundWithUsdc, usdc } from "@workspace/wallet/testnet";
import type { UIMessageChunk } from "ai";

import { humanCheckHeader, walletHeader } from "../src/agent/agent-turn";
import { enrollWallet, freshUsername } from "./device";

const agentEndpoint = "**/api/agent";

const proposedLink = {
  asset: { id: `USDC:${usdc.getIssuer()}`, code: usdc.getCode() },
  amount: "0.5",
  risks: [],
};

const proposal: ReadonlyArray<UIMessageChunk> = [
  { type: "start" },
  { type: "start-step" },
  {
    type: "tool-input-available",
    toolCallId: "link-1",
    toolName: "propose_payment_link",
    input: { asset: proposedLink.asset.id, amount: proposedLink.amount },
  },
  {
    type: "tool-output-available",
    toolCallId: "link-1",
    output: proposedLink,
  },
  { type: "finish-step" },
  { type: "finish" },
];

const eventStream = (chunks: ReadonlyArray<UIMessageChunk>) =>
  `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`;

test("opens the link review from a Willow proposal and creates the link with the passkey", async ({
  page,
}) => {
  test.setTimeout(600_000);

  const asked: Array<{ wallet: string; humanChecked: boolean }> = [];

  await page.route(agentEndpoint, (route) => {
    const headers = route.request().headers();

    asked.push({
      wallet: headers[walletHeader] ?? "",
      humanChecked: headers[humanCheckHeader] !== undefined,
    });

    return route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/event-stream",
        "x-vercel-ai-ui-message-stream": "v1",
      },
      body: eventStream(proposal),
    });
  });

  const { address } = await enrollWallet(page, freshUsername());

  await fundWithUsdc(address, "1");

  await page.goto("/home");
  await page.getByTestId("willow-launcher").click();
  await page.getByTestId("willow-request").fill("link");
  await page.getByTestId("willow-request").press("Enter");
  await page.getByTestId("agent-save-link").click();
  await page.getByTestId("agent-review").click();

  await expect(page.getByTestId("link-review")).toHaveAttribute(
    "data-amount",
    proposedLink.amount,
    { timeout: 30_000 },
  );
  await expect(page.getByTestId("link-review")).toHaveAttribute(
    "data-saved",
    "false",
  );

  await page.getByTestId("confirm-link").click();
  await expect(page.getByTestId("link-created")).toBeVisible({
    timeout: 120_000,
  });

  expect(asked).toEqual([{ wallet: address, humanChecked: true }]);
});
