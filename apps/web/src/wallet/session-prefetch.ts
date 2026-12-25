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

interface SessionPrefetch<A> {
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
  prefetched: Option.Option<A> | undefined,
) {
  const router = useRouter();

  useEffect(() => {
    if (prefetched === undefined) return;

    prefetch.hold(prefetched);
    void router.invalidate({ filter: (match) => match.routeId === routeId });
  }, [prefetched, prefetch, router, routeId]);
}
