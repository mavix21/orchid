import { useState } from "react";
import { CheckIcon } from "lucide-react";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import { useNavigate } from "@tanstack/react-router";
import type { ChatAddToolOutputFunction } from "ai";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Item, ItemContent, ItemFooter } from "@workspace/ui/components/item";
import { baseAsset, parseAmount, precisionOf } from "@workspace/wallet";

import { DollarFigure } from "@/components/dollar-figure";
import { formattingLocale, formattingTimeZone } from "@/locale/format";
import { memoByteLimit, memoBytes } from "@/send/intent";
import { m } from "@/paraglide/messages";
import type {
  AgentMessage,
  AgentPart,
  AssetView,
  RiskFlag,
} from "./agent-message";
import { answerLimit } from "./agent-turn";

const proposalTypes = [
  "tool-propose_transfer",
  "tool-propose_payment_link",
  "tool-propose_take_back",
] as const;

const walletReadTypes = [
  "tool-wallet_overview",
  "tool-recent_activity",
  "tool-payment_links",
] as const;

type Answer = ChatAddToolOutputFunction<AgentMessage>;

const riskText: Readonly<Record<RiskFlag, () => string>> = {
  first_payment: m.agent_risk_first_payment,
  lookalike_username: m.agent_risk_lookalike_username,
  external_address: m.agent_risk_external_address,
  memo_required: m.agent_risk_memo_required,
  muxed_address: m.agent_risk_muxed_address,
  large_share: m.agent_risk_large_share,
};

function Chosen({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2 self-start text-body text-muted-foreground">
      <CheckIcon aria-hidden className="size-4" />
      {children}
    </p>
  );
}

function ProposedAmount({
  amount,
  asset,
}: {
  amount: string;
  asset: AssetView;
}) {
  const dollars =
    asset.id === baseAsset.id
      ? parseAmount(amount, precisionOf(baseAsset))
      : Option.none();

  return Option.match(dollars, {
    onSome: (value) => <DollarFigure dollars={value} className="text-h1" />,
    onNone: () => (
      <p className="font-display text-h1">
        {m.agent_amount({ amount, asset: asset.code })}
      </p>
    ),
  });
}

function Proposal({
  title,
  amount,
  asset,
  risks,
  outdated,
  onConfirm,
}: {
  title: string;
  amount: string;
  asset: AssetView;
  risks: ReadonlyArray<RiskFlag>;
  outdated: boolean;
  onConfirm: () => void;
}) {
  return (
    <Item variant="outline" data-testid="agent-proposal">
      <ItemContent>
        <p className="text-body text-muted-foreground">{title}</p>
        <ProposedAmount amount={amount} asset={asset} />
        {risks.map((risk) => (
          <p key={risk} className="text-body text-destructive">
            {riskText[risk]()}
          </p>
        ))}
      </ItemContent>
      <ItemFooter>
        <Button
          className="w-full"
          disabled={outdated}
          onClick={onConfirm}
          data-testid="agent-confirm"
        >
          {m.agent_confirm()}
        </Button>
      </ItemFooter>
    </Item>
  );
}

const createdOn = (createdAt: string) =>
  new Date(createdAt).toLocaleString(formattingLocale(), {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: formattingTimeZone(),
  });

const fieldLabel = {
  amount: m.agent_field_amount,
  recipient: m.agent_field_recipient,
};

function AnswerForm({
  problem,
  onSubmit,
  children,
}: {
  problem: (value: string) => string | undefined;
  onSubmit: (value: string) => void;
  children: React.ReactNode;
}) {
  const [value, setValue] = useState("");
  const [shown, setShown] = useState<string>();

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();

        const typed = value.trim();
        const found = problem(typed);

        setShown(found);

        if (typed !== "" && found === undefined) onSubmit(typed);
      }}
    >
      {children}
      <div className="flex gap-2">
        <Input
          value={value}
          maxLength={answerLimit}
          aria-label={m.agent_answer_placeholder()}
          aria-invalid={shown !== undefined}
          placeholder={m.agent_answer_placeholder()}
          onChange={(event) => setValue(event.target.value)}
        />
        <Button type="submit" size="sm">
          {m.agent_answer_send()}
        </Button>
      </div>
      {shown === undefined ? null : (
        <p role="alert" className="text-body text-destructive">
          {shown}
        </p>
      )}
    </form>
  );
}

const noProblem = () => undefined;

const memoProblem = (memo: string) =>
  memoBytes(memo) > memoByteLimit ? m.send_memo_too_long() : undefined;

function ValueQuestion({
  field,
  question,
  onSubmit,
}: {
  field: keyof typeof fieldLabel;
  question: string;
  onSubmit: (value: string) => void;
}) {
  return (
    <AnswerForm problem={noProblem} onSubmit={onSubmit}>
      <p className="text-caption text-muted-foreground">
        {fieldLabel[field]()}
      </p>
      <p>{question}</p>
    </AnswerForm>
  );
}

function MemoQuestion({
  question,
  onSubmit,
}: {
  question: string;
  onSubmit: (value: string) => void;
}) {
  return (
    <AnswerForm problem={memoProblem} onSubmit={onSubmit}>
      <p>{question}</p>
    </AnswerForm>
  );
}

function Choices({
  question,
  options,
  onChoose,
}: {
  question: string;
  options: ReadonlyArray<{ readonly id: string; readonly label: string }>;
  onChoose: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p>{question}</p>
      <div className="flex flex-wrap gap-2">
        {options.map((option) => (
          <Button
            key={option.id}
            size="sm"
            variant="secondary"
            onClick={() => onChoose(option.id)}
          >
            {option.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

const assetOptions = (assets: ReadonlyArray<AssetView>) =>
  assets.map((asset) => ({
    id: asset.id,
    label: assets.some(
      (other) => other.code === asset.code && other.id !== asset.id,
    )
      ? m.agent_asset_variant({
          asset: asset.code,
          mark: (asset.id.split(":").at(1) ?? "").slice(0, 4),
        })
      : asset.code,
  }));

type ProposedRecipient = Extract<
  AgentPart,
  { type: "tool-propose_transfer"; state: "output-available" }
>["output"]["recipient"];

const recipientLabel = (recipient: ProposedRecipient) =>
  Match.value(recipient).pipe(
    Match.tag("Wallet", ({ username }) => `@${username}`),
    Match.tag(
      "External",
      ({ exchange }) => exchange ?? m.agent_external_recipient(),
    ),
    Match.exhaustive,
  );

export function AgentToolPart({
  part,
  assets,
  answer,
  outdated,
}: {
  part: AgentPart;
  assets: ReadonlyArray<AssetView>;
  answer: Answer;
  outdated: boolean;
}) {
  const navigate = useNavigate();

  return Match.value(part).pipe(
    Match.withReturnType<React.ReactNode>(),
    Match.when(
      { type: "tool-choose_asset", state: "output-available" },
      ({ output }) => (
        <Chosen>{m.agent_asset_chosen({ asset: output.asset.code })}</Chosen>
      ),
    ),
    Match.when(
      { type: "tool-choose_asset", state: "input-available" },
      ({ toolCallId }) => (
        <Choices
          question={m.agent_choose_asset()}
          options={assetOptions(assets)}
          onChoose={(id) => {
            const asset = assets.find((candidate) => candidate.id === id);

            if (asset !== undefined)
              void answer({
                tool: "choose_asset",
                toolCallId,
                output: { asset },
              });
          }}
        />
      ),
    ),
    Match.when(
      { type: "tool-choose_one", state: "output-available" },
      ({ output }) => (
        <Chosen>{m.agent_answered({ value: output.choice })}</Chosen>
      ),
    ),
    Match.when(
      { type: "tool-choose_one", state: "input-available" },
      ({ toolCallId, input }) => (
        <Choices
          question={input.question}
          options={input.options.map((option) => ({
            id: option,
            label: option,
          }))}
          onChoose={(choice) =>
            void answer({ tool: "choose_one", toolCallId, output: { choice } })
          }
        />
      ),
    ),
    Match.when(
      { type: "tool-ask_value", state: "output-available" },
      ({ output }) => (
        <Chosen>{m.agent_answered({ value: output.value })}</Chosen>
      ),
    ),
    Match.when(
      { type: "tool-ask_value", state: "input-available" },
      ({ toolCallId, input }) => (
        <ValueQuestion
          field={input.field}
          question={input.question}
          onSubmit={(value) =>
            void answer({ tool: "ask_value", toolCallId, output: { value } })
          }
        />
      ),
    ),
    Match.when(
      { type: "tool-ask_memo", state: "output-available" },
      ({ output }) => (
        <Chosen>{m.agent_answered({ value: output.value })}</Chosen>
      ),
    ),
    Match.when(
      { type: "tool-ask_memo", state: "input-available" },
      ({ toolCallId, input }) => (
        <MemoQuestion
          question={input.question}
          onSubmit={(value) =>
            void answer({ tool: "ask_memo", toolCallId, output: { value } })
          }
        />
      ),
    ),
    Match.when(
      { type: "tool-propose_transfer", state: "output-available" },
      ({ output }) => (
        <Proposal
          title={m.agent_transfer_proposal({
            recipient: recipientLabel(output.recipient),
          })}
          amount={output.amount}
          asset={output.asset}
          risks={output.risks}
          outdated={outdated}
          onConfirm={() =>
            void navigate({
              to: "/send/$asset",
              params: { asset: output.asset.id },
              state: {
                prefilledSend: {
                  destination: Match.value(output.recipient).pipe(
                    Match.withReturnType<"username" | "address">(),
                    Match.tag("Wallet", () => "username"),
                    Match.tag("External", () => "address"),
                    Match.exhaustive,
                  ),
                  form: {
                    recipient: Match.value(output.recipient).pipe(
                      Match.tag("Wallet", ({ username }) => username),
                      Match.tag("External", ({ address }) => address),
                      Match.exhaustive,
                    ),
                    amount: output.amount,
                    memo: output.memo?.value ?? "",
                  },
                },
              },
            })
          }
        />
      ),
    ),
    Match.when(
      { type: "tool-propose_payment_link", state: "output-available" },
      ({ output }) => (
        <Proposal
          title={m.agent_link_proposal()}
          amount={output.amount}
          asset={output.asset}
          risks={output.risks}
          outdated={outdated}
          onConfirm={() =>
            void navigate({
              to: "/send/$asset",
              params: { asset: output.asset.id },
              state: {
                prefilledSend: { destination: "link", amount: output.amount },
              },
            })
          }
        />
      ),
    ),
    Match.when(
      { type: "tool-propose_take_back", state: "output-available" },
      ({ output }) => (
        <Proposal
          title={m.agent_take_back_proposal({
            date: createdOn(output.createdAt),
          })}
          amount={output.amount}
          asset={output.asset}
          risks={[]}
          outdated={outdated}
          onConfirm={() =>
            void navigate({ to: "/links", state: { takeBack: output.link } })
          }
        />
      ),
    ),
    Match.when(
      { type: Match.is(...proposalTypes), state: "output-error" },
      () => <p>{m.agent_proposal_refused()}</p>,
    ),
    Match.when(
      { type: Match.is(...walletReadTypes), state: "output-error" },
      () => (
        <p className="text-body text-muted-foreground">
          {m.agent_read_failed()}
        </p>
      ),
    ),
    Match.orElse(() => null),
  );
}
