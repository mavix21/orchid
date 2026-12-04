import { useEffect, useRef, useState } from "react";
import type { ChatStatus } from "ai";
import { type MountedAvatar, mountAvatar } from "open-bot-avatar/dom";

import { willowBody, willowDefinition, willowInk } from "./willow-definition";
import { type WillowLook, isBusy, willowLookOf } from "./willow-state";

const celebrationMs = 4000;

export function useWillowLook(status: ChatStatus, running: boolean) {
  const [answered, setAnswered] = useState(false);
  const previous = useRef(status);

  useEffect(() => {
    const finished = isBusy(previous.current) && status === "ready";

    previous.current = status;
    setAnswered(finished);

    if (!finished) return;

    const settle = setTimeout(() => setAnswered(false), celebrationMs);

    return () => clearTimeout(settle);
  }, [status]);

  return willowLookOf({ status, answered, running });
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
