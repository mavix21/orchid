import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { Holding } from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  NoticedBalances,
  hasUnviewedBalance,
  noticeHolding,
  viewBalances,
} from "./noticed-balances";

const storageKey = "orchid-noticed-balances";

const StoredBalances = Schema.fromJsonString(NoticedBalances);

const decodeStored = Schema.decodeOption(StoredBalances);

const encodeStored = Schema.encodeSync(StoredBalances);

const listeners = new Set<() => void>();

const watchStored = (onChange: () => void) => {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);

  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
};

const storedText = () => {
  try {
    return localStorage.getItem(storageKey);
  } catch {
    return null;
  }
};

const nothingStored = () => null;

const readStored = (text: string | null) =>
  Option.flatMap(Option.fromNullishOr(text), (stored) => decodeStored(stored));

const store = (noticed: NoticedBalances) => {
  try {
    localStorage.setItem(storageKey, encodeStored(noticed));
  } catch {
    return;
  }

  for (const changed of listeners) changed();
};

const useNoticedBalances = () => {
  const text = useSyncExternalStore(watchStored, storedText, nothingStored);

  return useMemo(() => readStored(text), [text]);
};

export const useUnviewedBalance = () =>
  Option.exists(useNoticedBalances(), hasUnviewedBalance);

export const useNoticedDeposits = () =>
  Option.match(useNoticedBalances(), {
    onNone: () => [],
    onSome: ({ deposits }) => deposits,
  });

export function useBalanceNotice(holding: Holding, portfolioShown: boolean) {
  useEffect(() => {
    store(
      noticeHolding(readStored(storedText()), holding, DateTime.nowUnsafe()),
    );
  }, [holding]);

  useEffect(() => {
    if (portfolioShown)
      Option.map(readStored(storedText()), (noticed) =>
        store(viewBalances(noticed)),
      );
  }, [holding, portfolioShown]);
}
