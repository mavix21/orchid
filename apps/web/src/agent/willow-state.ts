import type { ChatStatus } from "ai";
import type { AvatarMood, AvatarState } from "open-bot-avatar";
import * as Match from "effect/Match";

export interface WillowMoment {
  readonly status: ChatStatus;
  readonly typing: boolean;
  readonly answered: boolean;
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
    Match.when({ status: "streaming" }, () => look("working")),
    Match.when({ status: "submitted" }, () => look("thinking")),
    Match.when({ typing: true }, () => look("thinking")),
    Match.when({ status: "error" }, () => look("blocked")),
    Match.when({ answered: true }, () => look("done", "happy")),
    Match.orElse(() => look("idle")),
  );
