import { useEffect } from "react";
import { useRouter } from "@tanstack/react-router";
import { type AccountAddress, SessionRequired } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { sessionAddress } from "./port.functions";

export const sessionWallet = sessionAddress.pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.fail(new SessionRequired()),
      onSome: (address: AccountAddress) => Effect.succeed(address),
    }),
  ),
);

export interface SessionPrefetch<A> {
  hold(prefetched: Option.Option<A>): void;
  take(): Option.Option<A>;
}

export function sessionPrefetch<A>(): SessionPrefetch<A> {
  let held = Option.none<A>();

  return {
    hold: (prefetched) => {
      held = prefetched;
    },
    take: () => {
      const taken = held;

      held = Option.none();

      return taken;
    },
  };
}

export function useDeviceRead<A>(
  routeId: string,
  prefetch: SessionPrefetch<A>,
  pending: Option.Option<Option.Option<A>>,
) {
  const router = useRouter();

  useEffect(() => {
    if (Option.isNone(pending)) return;

    prefetch.hold(pending.value);
    void router.invalidate({ filter: (match) => match.routeId === routeId });
  }, [pending, prefetch, router, routeId]);
}
