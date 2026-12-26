import { Asset, DestinationAddress, Username } from "@workspace/wallet";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import {
  ProposePaymentLink,
  ProposeTakeBack,
  ProposeTransfer,
  proposePaymentLink,
  proposeTakeBack,
  proposeTransfer,
} from "./agent-proposals.server";
import { answerLimit } from "./agent-turn";
import { ReadToolkit, readHandlers } from "./operations/read-toolkit.server";

export const ChooseAsset = Tool.make("choose_asset", {
  description:
    "Ask the user to pick the asset when their request does not name one, or says only dollars. Never assume an asset.",
  success: Schema.Struct({ asset: Asset }),
  execution: "client",
});

export const ChooseOne = Tool.make("choose_one", {
  description:
    "Ask which of two to four usernames the user meant. Use only usernames they gave, without @.",
  parameters: Schema.Struct({
    options: Schema.Array(Username).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(4),
    ),
  }),
  success: Schema.Struct({ choice: Username }),
  execution: "client",
});

const TypedAnswer = Schema.Struct({
  value: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(answerLimit),
  ),
});

export const AskValue = Tool.make("ask_value", {
  description:
    "Ask the user to type one missing value, such as an amount or a recipient. Never fill it in yourself.",
  parameters: Schema.Struct({
    field: Schema.Literals(["amount", "recipient"]),
  }),
  success: TypedAnswer,
  execution: "client",
});

export const AskMemo = Tool.make("ask_memo", {
  description:
    "Ask the user to type the memo one exchange address requires. Ask once for each address that needs a memo. Never fill it in yourself.",
  parameters: Schema.Struct({
    recipient: DestinationAddress.annotate({
      description: "The exchange address this memo is for",
    }),
  }),
  success: TypedAnswer,
  execution: "client",
});

export const AgentToolkit = Toolkit.merge(
  ReadToolkit,
  Toolkit.make(
    ProposeTransfer,
    ProposePaymentLink,
    ProposeTakeBack,
    ChooseAsset,
    ChooseOne,
    AskValue,
    AskMemo,
  ),
);

export const agentToolkitLayer = AgentToolkit.toLayer({
  ...readHandlers,
  propose_transfer: proposeTransfer,
  propose_payment_link: proposePaymentLink,
  propose_take_back: proposeTakeBack,
});
