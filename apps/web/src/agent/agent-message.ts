import type { UIDataTypes, UIMessage } from "ai";

import type { Asset } from "@workspace/wallet";
import type * as Tool from "effect/ai/Tool";
import type {
  ProposePaymentLink,
  ProposeTakeBack,
  ProposeTransfer,
} from "./agent-proposals.server";
import type {
  AskMemo,
  AskValue,
  ChooseAsset,
  ChooseOne,
} from "./agent-tools.server";
import type { RiskFlag as RiskFlagSchema } from "./operations/risks.server";

type AssetView = typeof Asset.Encoded;

type RiskFlag = typeof RiskFlagSchema.Encoded;

type ToolCall<T extends Tool.Any> = {
  input: T["parametersSchema"]["Encoded"];
  output: T["successSchema"]["Encoded"];
};

type AgentTools = {
  choose_asset: ToolCall<typeof ChooseAsset>;
  choose_one: ToolCall<typeof ChooseOne>;
  ask_value: ToolCall<typeof AskValue>;
  ask_memo: ToolCall<typeof AskMemo>;
  propose_transfer: ToolCall<typeof ProposeTransfer>;
  propose_payment_link: ToolCall<typeof ProposePaymentLink>;
  propose_take_back: ToolCall<typeof ProposeTakeBack>;
};

export type AgentMessage = UIMessage<never, UIDataTypes, AgentTools>;

export type AgentPart = AgentMessage["parts"][number];

export type { AssetView, RiskFlag };

const clientTools = new Set([
  "tool-choose_asset",
  "tool-choose_one",
  "tool-ask_value",
  "tool-ask_memo",
]);

const lastStepOf = (message: AgentMessage) =>
  message.parts.slice(
    message.parts.map((part) => part.type).lastIndexOf("step-start") + 1,
  );

const answered = (part: AgentPart) =>
  "state" in part &&
  (part.state === "output-available" || part.state === "output-error");

export const answersComplete = (messages: ReadonlyArray<AgentMessage>) => {
  const last = messages.at(-1);

  if (last === undefined || last.role !== "assistant") return false;

  const tools = lastStepOf(last).filter((part) =>
    part.type.startsWith("tool-"),
  );

  return (
    tools.some((part) => clientTools.has(part.type)) && tools.every(answered)
  );
};
