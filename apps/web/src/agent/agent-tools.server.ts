import { Asset, DestinationAddress } from "@workspace/wallet";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";
import {
  AssessTransfer,
  ProposePaymentLink,
  ProposeTakeBack,
  ProposeTransfer,
  assessTransfer,
  proposePaymentLink,
  proposeTakeBack,
  proposeTransfer,
} from "./agent-proposals.server";
import {
  CheckRecipient,
  PaymentLinks,
  RecentActivity,
  WalletOverview,
  checkRecipient,
  paymentLinks,
  recentActivity,
  walletOverview,
} from "./agent-read-tools.server";
import { answerLimit } from "./agent-turn";

const questionLimit = 500;

const optionLimit = 200;

const Question = Schema.String.check(Schema.isMaxLength(questionLimit));

const Choice = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(optionLimit),
);

export const ChooseAsset = Tool.make("choose_asset", {
  description:
    "Ask the user to pick the asset when their request does not name one, or says only dollars. Never assume an asset.",
  parameters: Schema.Struct({ reason: Question }),
  success: Schema.Struct({ asset: Asset }),
  execution: "client",
});

export const ChooseOne = Tool.make("choose_one", {
  description:
    "Ask the user to choose between two to four readings of an ambiguous request, such as two possible recipients.",
  parameters: Schema.Struct({
    question: Question,
    options: Schema.Array(Choice).check(
      Schema.isMinLength(2),
      Schema.isMaxLength(4),
    ),
  }),
  success: Schema.Struct({ choice: Choice }),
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
    question: Question,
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
    question: Question,
  }),
  success: TypedAnswer,
  execution: "client",
});

export const ReadToolkit = Toolkit.make(
  WalletOverview,
  RecentActivity,
  PaymentLinks,
  CheckRecipient,
  AssessTransfer,
);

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

const readHandlers = {
  wallet_overview: () => walletOverview(),
  recent_activity: () => recentActivity(),
  payment_links: () => paymentLinks(),
  check_recipient: checkRecipient,
  assess_transfer: assessTransfer,
};

export const readToolkitLayer = ReadToolkit.toLayer(readHandlers);

export const agentToolkitLayer = AgentToolkit.toLayer({
  ...readHandlers,
  propose_transfer: proposeTransfer,
  propose_payment_link: proposePaymentLink,
  propose_take_back: proposeTakeBack,
});
