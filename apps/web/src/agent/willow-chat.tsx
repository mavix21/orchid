import { useEffect, useRef, useState } from "react";
import { ArrowUpIcon } from "lucide-react";
import { useChat } from "@ai-sdk/react";
import { Bubble, BubbleContent } from "@workspace/ui/components/bubble";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@workspace/ui/components/input-group";
import { Message, MessageContent } from "@workspace/ui/components/message";
import { type Holding, baseAsset } from "@workspace/wallet";
import * as Match from "effect/Match";

import { HumanCheckChallenge } from "@/wallet/human-check-widget";
import { m } from "@/paraglide/messages";
import type { AgentMessage } from "./agent-message";
import { AgentToolPart } from "./agent-parts";
import { requestLimit } from "./agent-turn";
import { conversationOf, refusalStatusOf } from "./assistant-conversation";
import { useLiveWillow, useWillowLook } from "./willow-avatar";
import { WillowReply } from "./willow-reply";
import {
  isBusy,
  isWritingReply,
  replyStepOf,
  runningToolOf,
} from "./willow-state";

const pickableAssetsOf = (holding: Holding) => {
  const held = holding.balances.map((balance) => balance.asset);

  return held.some((asset) => asset.id === baseAsset.id)
    ? held
    : [baseAsset, ...held];
};

const failureText = (error: Error) =>
  Match.value(refusalStatusOf(error)).pipe(
    Match.when(401, () => m.agent_session_required()),
    Match.when(403, () => m.human_check_refused()),
    Match.when(400, () => m.agent_conversation_full()),
    Match.when(413, () => m.agent_conversation_full()),
    Match.when(429, () => m.agent_rate_limited()),
    Match.orElse(() => m.agent_unavailable()),
  );

const stepText = (tool: string | undefined) =>
  Match.value(tool).pipe(
    Match.when("tool-wallet_overview", () => m.agent_step_balance()),
    Match.when("tool-recent_activity", () => m.agent_step_activity()),
    Match.when("tool-payment_links", () => m.agent_step_links()),
    Match.when("tool-check_recipient", () => m.agent_step_recipient()),
    Match.when("tool-assess_transfer", () => m.agent_step_payment()),
    Match.when("tool-propose_transfer", () => m.agent_step_transfer()),
    Match.when("tool-propose_payment_link", () => m.agent_step_link()),
    Match.when("tool-propose_take_back", () => m.agent_step_take_back()),
    Match.orElse(() => m.agent_step_thinking()),
  );

function WillowWorking({ tool }: { tool: string | undefined }) {
  return (
    <Bubble variant="muted" data-testid="willow-progress">
      <BubbleContent>
        <span className="flex items-center gap-2 text-muted-foreground">
          <span aria-hidden className="flex items-center gap-1">
            <span className="willow-dot" />
            <span className="willow-dot" />
            <span className="willow-dot" />
          </span>
          <span role="status">{stepText(tool)}</span>
        </span>
      </BubbleContent>
    </Bubble>
  );
}

function WillowSays({ children }: { children: React.ReactNode }) {
  return (
    <Message>
      <MessageContent>
        <Bubble variant="muted">
          <BubbleContent>{children}</BubbleContent>
        </Bubble>
      </MessageContent>
    </Message>
  );
}

export function WillowChat({
  holding,
  face,
  onAwake,
}: {
  holding: Holding;
  face: HTMLElement | null;
  onAwake: (awake: boolean) => void;
}) {
  const [draft, setDraft] = useState("");

  const transcript = useRef<HTMLDivElement>(null);

  const { messages, sendMessage, addToolOutput, status, error } =
    useChat<AgentMessage>({ chat: conversationOf(holding.profile.address) });

  const busy = isBusy(status);
  const running = busy ? runningToolOf(messages) : undefined;
  const look = useWillowLook(status, running !== undefined);
  const working = busy && !isWritingReply(messages);
  const lastAt = messages.length - 1;

  useLiveWillow(face, look, onAwake);

  useEffect(() => {
    transcript.current?.scrollTo({ top: transcript.current.scrollHeight });
  }, [messages, error, working]);

  const assets = pickableAssetsOf(holding);

  const lastAskedAt = messages
    .map((message) => message.role)
    .lastIndexOf("user");

  const send = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (draft.trim() === "") return;

    void sendMessage({ text: draft });
    setDraft("");
  };

  return (
    <>
      <div
        ref={transcript}
        className="willow-transcript flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-4"
      >
        <WillowSays>{m.agent_intro()}</WillowSays>
        {messages.map((message, at) => (
          <Message
            key={message.id}
            align={message.role === "user" ? "end" : "start"}
          >
            <MessageContent>
              {message.parts.map((part, index) =>
                part.type === "text" ? (
                  part.text.trim() === "" ? null : (
                    <Bubble
                      key={`${message.id}-${index}`}
                      variant={message.role === "user" ? "default" : "muted"}
                      align={message.role === "user" ? "end" : "start"}
                    >
                      <BubbleContent>
                        {message.role === "user" ? (
                          part.text
                        ) : (
                          <WillowReply
                            text={part.text}
                            streaming={part.state === "streaming"}
                          />
                        )}
                      </BubbleContent>
                    </Bubble>
                  )
                ) : (
                  <AgentToolPart
                    key={`${message.id}-${index}`}
                    part={part}
                    assets={assets}
                    answer={addToolOutput}
                    outdated={at < lastAskedAt}
                  />
                ),
              )}
              {working && at === lastAt && message.role === "assistant" ? (
                <WillowWorking key={replyStepOf(message)} tool={running} />
              ) : null}
            </MessageContent>
          </Message>
        ))}
        {working && messages.at(-1)?.role !== "assistant" ? (
          <Message>
            <MessageContent>
              <WillowWorking tool={running} />
            </MessageContent>
          </Message>
        ) : null}
        {error === undefined ? null : (
          <p role="alert" className="text-body text-destructive">
            {failureText(error)}
          </p>
        )}
      </div>
      <form className="relative p-3" onSubmit={send}>
        <HumanCheckChallenge />
        <InputGroup>
          <InputGroupInput
            value={draft}
            maxLength={requestLimit}
            placeholder={m.agent_placeholder()}
            aria-label={m.agent_placeholder()}
            data-testid="willow-request"
            onChange={(event) => setDraft(event.target.value)}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              type="submit"
              variant="default"
              size="icon-sm"
              aria-label={m.agent_send()}
              disabled={busy}
            >
              <ArrowUpIcon />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </form>
    </>
  );
}
