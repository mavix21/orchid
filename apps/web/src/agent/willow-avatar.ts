import { useEffect, useRef, useState } from "react";
import type { ChatStatus } from "ai";
import { type MountedAvatar, mountAvatar } from "open-bot-avatar/dom";

import { willowBody, willowDefinition, willowInk } from "./willow-definition";
import { type WillowLook, willowLookOf } from "./willow-state";

const typingPauseMs = 1200;

const celebrationMs = 4000;

const busy: ReadonlySet<ChatStatus> = new Set(["submitted", "streaming"]);

export function useWillowLook(status: ChatStatus) {
  const [typing, setTyping] = useState(false);
  const [answered, setAnswered] = useState(false);
  const previous = useRef(status);
  const typingTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const finished = busy.has(previous.current) && status === "ready";

    previous.current = status;
    setAnswered(finished);

    if (!finished) return;

    const settle = setTimeout(() => setAnswered(false), celebrationMs);

    return () => clearTimeout(settle);
  }, [status]);

  useEffect(() => () => clearTimeout(typingTimer.current), []);

  const noteTyping = () => {
    setTyping(true);
    setAnswered(false);
    clearTimeout(typingTimer.current);
    typingTimer.current = setTimeout(() => setTyping(false), typingPauseMs);
  };

  const stopTyping = () => {
    clearTimeout(typingTimer.current);
    setTyping(false);
  };

  return {
    look: willowLookOf({ status, typing, answered }),
    noteTyping,
    stopTyping,
  };
}

export function useLiveWillow(
  host: HTMLElement | null,
  look: WillowLook,
  onAwake: (awake: boolean) => void,
) {
  const avatar = useRef<MountedAvatar | null>(null);

  useEffect(() => {
    if (host === null) return;

    const mounted = mountAvatar(host, {
      definition: willowDefinition,
      color: willowBody,
      eyeColor: willowInk,
      label: "",
    });

    avatar.current = mounted;
    onAwake(true);

    return () => {
      mounted.destroy();
      avatar.current = null;
      onAwake(false);
    };
  }, [host, onAwake]);

  useEffect(() => {
    avatar.current?.update({ state: look.state, mood: look.mood });
  }, [host, look.state, look.mood]);
}
