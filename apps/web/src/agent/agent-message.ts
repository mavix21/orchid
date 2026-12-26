import type { UIMessage } from "ai";

import type { Asset } from "@workspace/wallet";
import type { AgentToolkit } from "./agent-tools.server";
import type { RiskFlag as RiskFlagSchema } from "./operations/risks.server";

type AssetView = typeof Asset.Encoded;

type RiskFlag = typeof RiskFlagSchema.Encoded;

type Tools = typeof AgentToolkit.tools;

type AgentTools = {
  [Name in keyof Tools]: {
    input: Tools[Name] extends { readonly execution?: "client" }
      ? Tools[Name]["parametersSchema"]["Encoded"]
      : Record<string, never>;
    output: Tools[Name]["successSchema"]["Encoded"];
  };
};

export type AgentMessage = UIMessage<
  never,
  { scope: Record<string, never> },
  AgentTools
>;

export type AgentPart = AgentMessage["parts"][number];

export type { AssetView, RiskFlag };

export const clientTools: ReadonlySet<string> = new Set([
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
