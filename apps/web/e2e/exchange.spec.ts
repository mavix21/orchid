import { type Page, expect, test } from "@playwright/test";
import {
  AccountAddress,
  Amount,
  type Asset,
  DraftSwapStep,
  PositiveAmount,
  SigningRequest,
  SwapDraft,
  SwapFailed,
  SwapFunds,
  SwapFundsStep,
  SwapReceipt,
  SwapReceiptStep,
  SwapSettled,
  SwapStep,
  type SwapTerms,
  baseAsset,
  nativeAsset,
  swapMinimum,
} from "@workspace/wallet";
import { draftSwap, fundWithUsdc } from "@workspace/wallet/testnet";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  countPosts,
  enrollWallet,
  freshUsername,
  serverFunctionPath,
} from "./device";

const swapFunction = (name: string) =>
  serverFunctionPath("src/exchange/swaps.functions.ts", name);

const swapFundsPath = swapFunction("swapFundsFn");

const draftSwapPath = swapFunction("draftSwapFn");

const swapPath = swapFunction("swapFn");

const swapReceiptPath = swapFunction("swapReceiptFn");

const quotedOutput = PositiveAmount.make(200_000_000n);

const answerWith = async <S extends Schema.Codec<S["Type"], S["Encoded"]>>(
  page: Page,
  path: string,
  step: S,
  answer: () => Promise<S["Type"]> | S["Type"],
) => {
  const encode = Schema.encodeSync(step);

  await page.unroute(`**${path}`);
  await page.route(`**${path}`, async (route) =>
    route.fulfill({ json: { result: encode(await answer()) } }),
  );
};

const answerFunds = (page: Page) =>
  answerWith(page, swapFundsPath, SwapFundsStep, () =>
    SwapFunds.make({
      balances: [
        { asset: baseAsset, spendable: Amount.make(500_000_000n) },
        { asset: nativeAsset, spendable: Amount.make(500_000_000n) },
      ],
      unresolved: Option.none(),
    }),
  );

const quoteExchange = async (
  page: Page,
  walletAddress: string,
  source: Asset,
  destination: Asset,
  input: PositiveAmount,
  sendMax?: PositiveAmount,
) => {
  const wallet = Schema.decodeSync(AccountAddress)(walletAddress);
  const quoted: Array<SwapTerms> = [];

  await answerWith(page, draftSwapPath, DraftSwapStep, async () => {
    const now = await page.evaluate(() => Date.now());
    const maxTime = Math.floor(now / 1000) + 45;

    const terms: SwapTerms = {
      wallet,
      network: "testnet",
      route: crypto.randomUUID(),
      path: [],
      source,
      destination,
      input,
      netOutput: quotedOutput,
      ...(sendMax === undefined
        ? { minimum: swapMinimum(quotedOutput) }
        : { minimum: quotedOutput, sendMax }),
      commission: Amount.make(0n),
      networkFeePaidByHolder: Amount.make(0n),
      maxTime,
    };

    quoted.push(terms);

    return SwapDraft.make({
      terms,
      currentSequence: "41",
      request: new SigningRequest({
        envelope: draftSwap(terms, "41"),
        expiresAt: DateTime.makeUnsafe(maxTime * 1000),
      }),
    });
  });

  return (index: number) => {
    const terms = quoted[index];

    if (terms === undefined) throw new Error(`No quote ${index} was asked for`);

    return terms;
  };
};

const settled = (terms: SwapTerms) =>
  SwapSettled.make({
    spent: terms.input,
    received: quotedOutput,
    settledAt: DateTime.makeUnsafe("2026-12-28T00:00:00Z"),
  });

const reviewed = async (
  page: Page,
  { route, source, destination }: SwapTerms,
  amounts: { readonly input: string; readonly minimum: string },
) => {
  const review = page.getByTestId("exchange-review");
  const summary = page.getByTestId("exchange-summary");

  await expect(review).toHaveAttribute("data-route", route);
  await expect(review).toHaveAttribute("data-standing", "current");
  await expect(summary).toHaveAttribute("data-source", source.id);
  await expect(summary).toHaveAttribute("data-destination", destination.id);
  await expect(summary).toHaveAttribute("data-input", amounts.input);
  await expect(summary).toHaveAttribute("data-minimum", amounts.minimum);
};

const concludedAs = (page: Page, outcome: string) =>
  expect(page.getByTestId("exchange-outcome")).toHaveAttribute(
    "data-outcome",
    outcome,
    { timeout: 30_000 },
  );

const cancelNextPasskey = (page: Page) =>
  page.evaluate(() => {
    const credentials = navigator.credentials;
    const get = credentials.get.bind(credentials);

    credentials.get = () => {
      credentials.get = get;

      return Promise.reject(new DOMException("Cancelled", "NotAllowedError"));
    };
  });

test("asks for another review when the price lapses, then completes the exchange", async ({
  page,
}) => {
  test.setTimeout(240_000);

  const { address } = await enrollWallet(page, freshUsername());

  const quote = await quoteExchange(
    page,
    address,
    baseAsset,
    nativeAsset,
    PositiveAmount.make(25_000_000n),
  );

  const amounts = { input: "2.5", minimum: "19.9" };
  const submissions = countPosts(page, swapPath);

  await answerFunds(page);
  await answerWith(page, swapPath, SwapStep, () => settled(quote(1)));
  await page.clock.install();

  await fundWithUsdc(address, "3");
  await page.goto("/home?view=portfolio");
  await page.getByTestId("held-currency").click();
  await page.getByTestId("open-exchange").click();
  await page.getByTestId("exchange-amount").fill("2.5");
  await page.getByTestId("review-exchange").click();
  await expect(page.getByTestId("confirm-exchange")).toBeEnabled();
  await reviewed(page, quote(0), amounts);

  await page.clock.fastForward("00:45");
  await expect(page.getByTestId("exchange-review")).toHaveAttribute(
    "data-standing",
    "lapsed",
  );
  await expect(page.getByTestId("confirm-exchange")).toBeHidden();

  await page.getByTestId("refresh-price").click();
  await expect(page.getByTestId("price-renewed")).toBeVisible();
  await reviewed(page, quote(1), amounts);
  expect(submissions()).toBe(0);

  await page.getByTestId("confirm-exchange").click();
  await concludedAs(page, "SwapSettled");
  expect(submissions()).toBe(1);

  await page.getByTestId("view-activity").click();
  await expect(page).toHaveURL(
    (url) => url.searchParams.get("entry") === quote(1).route,
  );
});

test("survives a declined passkey, a moved price and a lost answer without submitting twice", async ({
  page,
}) => {
  test.setTimeout(240_000);

  const { address } = await enrollWallet(page, freshUsername());

  const quote = await quoteExchange(
    page,
    address,
    nativeAsset,
    baseAsset,
    PositiveAmount.make(400_000_000n),
    PositiveAmount.make(402_000_000n),
  );

  const amounts = { input: "40", minimum: "20" };
  const submissions = countPosts(page, swapPath);

  await answerFunds(page);
  await answerWith(page, swapPath, SwapStep, () =>
    SwapFailed.make({ reason: "aboveMaximum" }),
  );

  await page.goto("/exchange?source=native");
  await page.getByTestId("exchange-receive").fill("20");
  await page.getByTestId("review-exchange").click();
  await expect(page.getByTestId("confirm-exchange")).toBeEnabled();
  await reviewed(page, quote(0), amounts);

  await cancelNextPasskey(page);
  await page.getByTestId("confirm-exchange").click();
  await expect(page.getByRole("alert")).toBeVisible();
  await reviewed(page, quote(0), amounts);
  expect(submissions()).toBe(0);

  await page.getByTestId("confirm-exchange").click();
  await concludedAs(page, "SwapFailed");

  await page.getByTestId("retry-exchange").click();
  await expect(page.getByTestId("confirm-exchange")).toBeEnabled();
  await reviewed(page, quote(1), amounts);

  await page.unroute(`**${swapPath}`);
  await page.route(`**${swapPath}`, (route) => route.abort());
  await page.route(`**${swapReceiptPath}`, (route) => route.abort());
  await page.getByTestId("confirm-exchange").click();
  await expect(page.getByTestId("exchange-stalled")).toBeVisible({
    timeout: 30_000,
  });

  await page.route(`**${swapFundsPath}`, (route) => route.abort());
  await answerWith(page, swapReceiptPath, SwapReceiptStep, () =>
    SwapReceipt.make({ terms: quote(1), state: settled(quote(1)) }),
  );
  await page.goto("/exchange");
  await concludedAs(page, "SwapSettled");
  expect(submissions()).toBe(2);
});
