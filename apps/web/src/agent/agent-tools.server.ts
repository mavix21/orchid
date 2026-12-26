import { Asset, DestinationAddress } from "@workspace/wallet";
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

const TypedAnswer = Schema.Struct({
  value: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(answerLimit),
  ),
});

export const AskValue = Tool.make("ask_value", {
  description:
    "Ask the user to type the amount or recipient when missing or unclear. Never fill it in yourself.",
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
