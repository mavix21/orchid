import type { ChatStatus } from "ai";
import type { AvatarMood, AvatarState } from "open-bot-avatar";
import * as Match from "effect/Match";

import type { AgentMessage } from "./agent-message";

export interface WillowMoment {
  readonly status: ChatStatus;
  readonly answered: boolean;
  readonly running: boolean;
}

export interface WillowLook {
  readonly state: AvatarState;
  readonly mood: AvatarMood;
}

const look = (
  state: AvatarState,
  mood: AvatarMood = "neutral",
): WillowLook => ({
  state,
  mood,
});

export const willowLookOf = (moment: WillowMoment): WillowLook =>
  Match.value(moment).pipe(
    Match.when({ status: "streaming", running: true }, () => look("working")),
    Match.when({ status: "submitted", running: true }, () => look("working")),
    Match.when({ status: "streaming" }, () => look("thinking")),
    Match.when({ status: "submitted" }, () => look("thinking")),
    Match.when({ status: "error" }, () => look("blocked")),
    Match.when({ answered: true }, () => look("done", "happy")),
    Match.orElse(() => look("idle")),
  );

const busy: ReadonlySet<ChatStatus> = new Set(["submitted", "streaming"]);

export const isBusy = (status: ChatStatus) => busy.has(status);

const replyTailOf = (messages: ReadonlyArray<AgentMessage>) => {
  const last = messages.at(-1);

  return last?.role === "assistant" ? last.parts.at(-1) : undefined;
};

export const runningToolOf = (messages: ReadonlyArray<AgentMessage>) => {
  const tail = replyTailOf(messages);

  return tail !== undefined &&
    "toolCallId" in tail &&
    (tail.state === "input-streaming" || tail.state === "input-available")
    ? tail.type
    : undefined;
};

export const isWritingReply = (messages: ReadonlyArray<AgentMessage>) => {
  const tail = replyTailOf(messages);

  return tail?.type === "text" && tail.text.trim() !== "";
};

export const replyStepOf = (message: AgentMessage) => {
  const tail = message.parts.at(-1);

  return `${message.parts.length}-${tail !== undefined && "state" in tail ? tail.state : "open"}`;
};
