import * as Schema from "effect/Schema";
import * as Prompt from "effect/ai/Prompt";
import {
  ProposePaymentLink,
  ProposeTakeBack,
  ProposeTransfer,
} from "./agent-proposals.server";
import {
  CheckRecipient,
  PaymentLinks,
  RecentActivity,
  WalletOverview,
} from "./agent-read-tools.server";
import { AskValue, ChooseAsset, ChooseOne } from "./agent-tools.server";
import { requestLimit } from "./agent-turn";

const historyLimit = 40;

const replyLimit = 20_000;

const partLimit = 64;

const toolPartLimit = 16_384;

const toolCallIdLimit = 128;

const Text = Schema.String.check(Schema.isMaxLength(requestLimit));

const Reply = Schema.String.check(Schema.isMaxLength(replyLimit));

const ToolCallId = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(toolCallIdLimit),
);

const withinToolPart = Schema.makeFilter(
  (json: Schema.Json) => JSON.stringify(json).length <= toolPartLimit,
);

const BoundedJson = Schema.Json.check(withinToolPart);

const TextPart = Schema.Struct({ type: Schema.Literal("text"), text: Text });

const ReplyPart = Schema.Struct({ type: Schema.Literal("text"), text: Reply });

const StepStart = Schema.Struct({ type: Schema.Literal("step-start") });

const proposalTypes = [
  `tool-${ProposeTransfer.name}`,
  `tool-${ProposePaymentLink.name}`,
  `tool-${ProposeTakeBack.name}`,
] as const;

const ServerToolType = Schema.Literals([
  `tool-${WalletOverview.name}`,
  `tool-${RecentActivity.name}`,
  `tool-${PaymentLinks.name}`,
  `tool-${CheckRecipient.name}`,
  ...proposalTypes,
]);

const partOf = <
  Type extends Schema.Top,
  Input extends Schema.Top,
  Output extends Schema.Top,
>(
  type: Type,
  input: Input,
  output: Output,
) =>
  Schema.Union([
    Schema.Struct({
      type,
      toolCallId: ToolCallId,
      state: Schema.Literal("input-available"),
      input,
    }),
    Schema.Struct({
      type,
      toolCallId: ToolCallId,
      state: Schema.Literal("output-available"),
      input,
      output,
    }),
    Schema.Struct({
      type,
      toolCallId: ToolCallId,
      state: Schema.Literal("output-error"),
      input,
      errorText: Text,
    }),
  ]);

const ServerToolPart = partOf(ServerToolType, BoundedJson, BoundedJson);

const AssetAnswer = partOf(
  Schema.Literal(`tool-${ChooseAsset.name}`),
  ChooseAsset.parametersSchema,
  ChooseAsset.successSchema,
).check(
  Schema.makeFilter(
    (part) =>
      part.state !== "output-available" ||
      JSON.stringify(part.output).length <= toolPartLimit,
  ),
);

const ChoiceAnswer = partOf(
  Schema.Literal(`tool-${ChooseOne.name}`),
  ChooseOne.parametersSchema,
  ChooseOne.successSchema,
).check(
  Schema.makeFilter(
    (part) =>
      part.state !== "output-available" ||
      part.input.options.includes(part.output.choice),
  ),
);

const valueAnswerType = `tool-${AskValue.name}` as const;

const ValueAnswer = partOf(
  Schema.Literal(valueAnswerType),
  AskValue.parametersSchema,
  AskValue.successSchema,
);

const AssistantPart = Schema.Union([
  ReplyPart,
  StepStart,
  ServerToolPart,
  AssetAnswer,
  ChoiceAnswer,
  ValueAnswer,
]);

type AssistantPart = typeof AssistantPart.Type;

const UserTurn = Schema.Struct({
  role: Schema.Literal("user"),
  parts: Schema.Array(TextPart).check(Schema.isMaxLength(partLimit)),
});

const DroppedProposals = Schema.Record(
  ToolCallId,
  Schema.Literals(["cancelled", "changing"]),
);

type DroppedProposals = typeof DroppedProposals.Type;

const AssistantTurn = Schema.Struct({
  role: Schema.Literal("assistant"),
  parts: Schema.Array(AssistantPart).check(Schema.isMaxLength(partLimit)),
  metadata: Schema.optional(Schema.Struct({ dropped: DroppedProposals })),
});

type AssistantTurn = typeof AssistantTurn.Type;

export const ChatRequest = Schema.Struct({
  messages: Schema.Array(Schema.Union([UserTurn, AssistantTurn])).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(historyLimit),
  ),
});

export type ChatRequest = typeof ChatRequest.Type;

const proposals: ReadonlySet<string> = new Set(proposalTypes);

const skippedQuestion = "The user did not answer and wrote a new message.";

const droppedResult = {
  cancelled: "The user cancelled this proposal.",
  changing: "The user dropped this proposal to change it.",
};

const toolCallOf = (part: AssistantPart) =>
  part.type === "text" || part.type === "step-start"
    ? []
    : [
        Prompt.toolCallPart({
          id: part.toolCallId,
          name: part.type.slice("tool-".length),
          params: part.input,
          providerExecuted: false,
        }),
      ];

const toolResultOf = (part: AssistantPart, dropped: DroppedProposals) => {
  if (part.type === "text" || part.type === "step-start") return [];

  const name = part.type.slice("tool-".length);

  const reason =
    proposals.has(part.type) && Object.hasOwn(dropped, part.toolCallId)
      ? dropped[part.toolCallId]
      : undefined;

  if (reason !== undefined)
    return [
      Prompt.toolResultPart({
        id: part.toolCallId,
        name,
        isFailure: true,
        result: droppedResult[reason],
        providerExecuted: false,
      }),
    ];

  if (part.state === "input-available")
    return [
      Prompt.toolResultPart({
        id: part.toolCallId,
        name,
        isFailure: true,
        result: skippedQuestion,
        providerExecuted: false,
      }),
    ];

  if (part.state === "output-error")
    return [
      Prompt.toolResultPart({
        id: part.toolCallId,
        name,
        isFailure: true,
        result: part.errorText,
        providerExecuted: false,
      }),
    ];

  return [
    Prompt.toolResultPart({
      id: part.toolCallId,
      name,
      isFailure: false,
      result: part.output,
      providerExecuted: false,
    }),
  ];
};

const stepsOf = (parts: ReadonlyArray<AssistantPart>) => {
  const steps: Array<Array<AssistantPart>> = [[]];

  for (const part of parts) {
    if (part.type === "step-start") steps.push([]);
    else steps.at(-1)?.push(part);
  }

  return steps;
};

const assistantMessagesOf = ({ parts, metadata }: AssistantTurn) =>
  stepsOf(parts).flatMap((step) => {
    const texts = step.flatMap((part) =>
      part.type === "text" ? [Prompt.textPart({ text: part.text })] : [],
    );

    const calls = step.flatMap(toolCallOf);

    const results = step.flatMap((part) =>
      toolResultOf(part, metadata?.dropped ?? {}),
    );

    const content = [...texts, ...calls];

    if (content.length === 0) return [];

    const said = Prompt.assistantMessage({ content });

    return results.length === 0
      ? [said]
      : [said, Prompt.toolMessage({ content: results })];
  });

export const promptOf = (request: ChatRequest) =>
  Prompt.fromMessages(
    request.messages.flatMap((turn): ReadonlyArray<Prompt.Message> =>
      turn.role === "user"
        ? [
            Prompt.userMessage({
              content: turn.parts.map((part) =>
                Prompt.textPart({ text: part.text }),
              ),
            }),
          ]
        : assistantMessagesOf(turn),
    ),
  );

export const typedMemosOf = (request: ChatRequest) =>
  request.messages
    .slice(request.messages.map((turn) => turn.role).lastIndexOf("user") + 1)
    .flatMap((turn) =>
      turn.role === "user"
        ? []
        : turn.parts.flatMap((part) =>
            part.type === valueAnswerType &&
            part.state === "output-available" &&
            part.input.field === "memo"
              ? [part.output.value]
              : [],
          ),
    );
