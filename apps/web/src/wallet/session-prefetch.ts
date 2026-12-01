import { useEffect } from "react";
import { useRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { SessionRequired } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { renderedWallet } from "./port.functions";

const answerRenderedWallet = () => Effect.runPromiseExit(renderedWallet);

const requestRenderedWallets = new WeakMap<
  Request,
  ReturnType<typeof answerRenderedWallet>
>();

const requestRenderedWallet = createIsomorphicFn()
  .server(() => {
    const request = getRequest();

    const answered =
      requestRenderedWallets.get(request) ?? answerRenderedWallet();

    requestRenderedWallets.set(request, answered);

    return answered;
  })
  .client(answerRenderedWallet);

export const renderedSession = Effect.promise(requestRenderedWallet).pipe(
  Effect.flatten,
);

export const sessionWallet = renderedSession.pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.fail(new SessionRequired()),
      onSome: Effect.succeed,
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
