import {
  AccountAddress,
  Amount,
  PositiveAmount,
  SigningRequest,
  SwapDraft,
  UnsignedEnvelope,
  baseAsset,
  nativeAsset,
} from "@workspace/wallet";
import { Keypair } from "@stellar/stellar-sdk";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import {
  type ExchangeEntry,
  ExchangeAnswer,
  ExchangeEvent,
  ExchangeStep,
  reduceExchange,
} from "../src/exchange/exchange-step";

const wallet = Schema.decodeSync(AccountAddress)(Keypair.random().publicKey());

const draftOf = (route: string) =>
  SwapDraft.make({
    terms: {
      wallet,
      network: "testnet",
      route,
      path: [],
      source: baseAsset,
      destination: nativeAsset,
      input: PositiveAmount.make(25_000_000n),
      netOutput: PositiveAmount.make(200_000_000n),
      minimum: PositiveAmount.make(199_000_000n),
      commission: Amount.make(0n),
      networkFeePaidByHolder: Amount.make(0n),
      maxTime: 45,
    },
    currentSequence: "41",
    request: new SigningRequest({
      envelope: UnsignedEnvelope.make("AAAA"),
      expiresAt: DateTime.makeUnsafe(45_000),
    }),
  });

const entry: ExchangeEntry = {
  side: "source",
  source: baseAsset,
  destination: nativeAsset,
  amount: "2.5",
};

const first = draftOf("first");
const second = draftOf("second");

const answered = (answer: ExchangeAnswer) => ExchangeEvent.Answered({ answer });

const after = (step: ExchangeStep, ...events: ReadonlyArray<ExchangeEvent>) =>
  events.reduce(reduceExchange, step);

const reviewed = after(
  ExchangeStep.Entering({ entry, problem: Option.none() }),
  ExchangeEvent.QuoteStarted(),
  answered(ExchangeAnswer.Drafted({ draft: first })),
);

const renewal = ExchangeStep.Reviewed({
  entry,
  draft: second,
  standing: "current",
  renewed: true,
  problem: Option.none(),
});

it("a lapsed price cannot be confirmed until its replacement is reviewed", () => {
  const lapsed = after(reviewed, ExchangeEvent.Lapsed({ draft: first }));

  expect(lapsed).toMatchObject({ standing: "lapsed", draft: first });
  expect(after(lapsed, ExchangeEvent.ConfirmStarted())).toEqual(lapsed);
  expect(
    after(
      lapsed,
      ExchangeEvent.QuoteStarted(),
      answered(ExchangeAnswer.Drafted({ draft: second })),
      ExchangeEvent.Lapsed({ draft: first }),
    ),
  ).toEqual(renewal);
});

it("a price refused after signing is replaced for another review", () => {
  expect(
    after(
      reviewed,
      ExchangeEvent.ConfirmStarted(),
      ExchangeEvent.Signed({ route: first.terms.route }),
      answered(ExchangeAnswer.Outdated()),
      answered(ExchangeAnswer.Drafted({ draft: second })),
    ),
  ).toEqual(renewal);
});

it("an exchange with no answer after signing stays tracked instead of editable", () => {
  expect(
    after(
      reviewed,
      ExchangeEvent.ConfirmStarted(),
      ExchangeEvent.Signed({ route: first.terms.route }),
      answered(ExchangeAnswer.Unresolved({ message: "offline" })),
    ),
  ).toEqual(
    ExchangeStep.Stalled({
      entry,
      route: first.terms.route,
      message: "offline",
    }),
  );
});
