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
import {
  Message,
  MessageContent,
  MessageGroup,
} from "@workspace/ui/components/message";
import { type Holding, baseAsset } from "@workspace/wallet";
import * as Match from "effect/Match";

import { HumanCheckWidget } from "@/wallet/human-check-widget";
import { m } from "@/paraglide/messages";
import type { AgentMessage, AgentPart, DroppedProposal } from "./agent-message";
import { AgentToolPart } from "./agent-parts";
import { requestLimit } from "./agent-turn";
import { conversationOf, refusalStatusOf } from "./assistant-conversation";
import { useLiveWillow, useWillowLook } from "./willow-avatar";

const pickableAssetsOf = (holding: Holding) => {
  const held = holding.balances.map((balance) => balance.asset);

  return held.some((asset) => asset.id === baseAsset.id)
    ? held
    : [baseAsset, ...held];
};

const droppedText: Readonly<Record<DroppedProposal, () => string>> = {
  cancelled: m.agent_proposal_cancelled,
  changing: m.agent_proposal_changing,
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

const droppedOf = (message: AgentMessage, part: AgentPart) =>
  "toolCallId" in part ? message.metadata?.dropped[part.toolCallId] : undefined;

function ToolPart({
  dropped,
  children,
}: {
  dropped: DroppedProposal | undefined;
  children: React.ReactNode;
}) {
  return dropped === undefined ? (
    children
  ) : (
    <p className="text-body text-muted-foreground">{droppedText[dropped]()}</p>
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

  const request = useRef<HTMLInputElement>(null);
  const transcript = useRef<HTMLDivElement>(null);

  const { messages, sendMessage, setMessages, addToolOutput, status, error } =
    useChat<AgentMessage>({ chat: conversationOf(holding.profile.address) });

  const { look, noteTyping, stopTyping } = useWillowLook(status);

  useLiveWillow(face, look, onAwake);

  useEffect(() => {
    transcript.current?.scrollTo({ top: transcript.current.scrollHeight });
  }, [messages, error]);

  const drop = (toolCallId: string, reason: DroppedProposal) =>
    setMessages((current) =>
      current.map((message) =>
        message.parts.some(
          (part) => "toolCallId" in part && part.toolCallId === toolCallId,
        )
          ? {
              ...message,
              metadata: {
                dropped: {
                  ...message.metadata?.dropped,
                  [toolCallId]: reason,
                },
              },
            }
          : message,
      ),
    );

  const assets = pickableAssetsOf(holding);

  const send = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (draft.trim() === "") return;

    stopTyping();
    void sendMessage({ text: draft });
    setDraft("");
  };

  return (
    <>
      <div
        ref={transcript}
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-4"
      >
        <MessageGroup>
          <WillowSays>{m.agent_intro()}</WillowSays>
          <p className="text-caption text-muted-foreground">
            {m.agent_disclosure()}
          </p>
        </MessageGroup>
        {messages.map((message) => (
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
                      <BubbleContent>{part.text}</BubbleContent>
                    </Bubble>
                  )
                ) : (
                  <ToolPart
                    key={`${message.id}-${index}`}
                    dropped={droppedOf(message, part)}
                  >
                    <AgentToolPart
                      part={part}
                      assets={assets}
                      answer={addToolOutput}
                      onCancel={(toolCallId) => drop(toolCallId, "cancelled")}
                      onChange={(toolCallId) => {
                        drop(toolCallId, "changing");
                        request.current?.focus();
                      }}
                    />
                  </ToolPart>
                ),
              )}
            </MessageContent>
          </Message>
        ))}
        {error === undefined ? null : (
          <p role="alert" className="text-body text-destructive">
            {failureText(error)}
          </p>
        )}
      </div>
      <HumanCheckWidget quiet />
      <form className="p-2 pr-18" onSubmit={send}>
        <InputGroup>
          <InputGroupInput
            ref={request}
            value={draft}
            maxLength={requestLimit}
            placeholder={m.agent_placeholder()}
            aria-label={m.agent_placeholder()}
            data-testid="willow-request"
            onChange={(event) => {
              setDraft(event.target.value);
              noteTyping();
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupButton
              type="submit"
              variant="default"
              size="icon-sm"
              aria-label={m.agent_send()}
              disabled={status === "submitted" || status === "streaming"}
            >
              <ArrowUpIcon />
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>
      </form>
    </>
  );
}
