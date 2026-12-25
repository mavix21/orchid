import { useSyncExternalStore } from "react";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

let lapsed = false;

const listeners = new Set<() => void>();

const set = (next: boolean) => {
  if (lapsed === next) return;

  lapsed = next;

  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

export const sessionLapse = {
  note: () => set(true),
  clear: () => set(false),
};

export const noteLapse = <A>(answer: A) =>
  Effect.sync(() => {
    if (Predicate.isTagged(answer, "SessionRequired")) sessionLapse.note();
  });

const lapsedOnServer = () => false;

export const useSessionLapsed = () =>
  useSyncExternalStore(subscribe, () => lapsed, lapsedOnServer);
