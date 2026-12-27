import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { ActivityOutcome, Holding } from "@workspace/wallet";
import type * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  NoticedBalances,
  type NoticedDeposits,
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

const nothingNoticed: NoticedDeposits = {
  deposits: [],
  arrivalsBeforeFirstCheck: [],
};

export const useNoticedDeposits = (): NoticedDeposits =>
  Option.getOrElse(useNoticedBalances(), () => nothingNoticed);

export function useBalanceNotice(
  {
    holding,
    activity,
    readAt,
  }: {
    holding: Holding;
    activity: ActivityOutcome;
    readAt: DateTime.Utc;
  },
  portfolioShown: boolean,
) {
  useEffect(() => {
    store(
      noticeHolding(
        readStored(storedText()),
        holding,
        Predicate.isTagged(activity, "RequestActivityPage")
          ? activity.page.entries
          : [],
        readAt,
      ),
    );
  }, [holding, activity, readAt]);

  useEffect(() => {
    if (portfolioShown)
      Option.map(readStored(storedText()), (noticed) =>
        store(viewBalances(noticed, readAt)),
      );
  }, [readAt, portfolioShown]);
}
