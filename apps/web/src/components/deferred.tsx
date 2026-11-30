import { type ComponentType, Suspense, createElement, use } from "react";

export interface Deferred<P extends object> {
  readonly Component: ComponentType<P>;
  readonly Suspending: ComponentType<P>;
  readonly preload: () => Promise<ComponentType<P>>;
}

export function afterFirstPaint(run: () => void) {
  const schedule = () =>
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(run)));

  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
}

export function deferred<P extends object>(
  load: () => Promise<ComponentType<P>>,
): Deferred<P> {
  let loaded: ComponentType<P> | undefined;
  let loading: Promise<ComponentType<P>> | undefined;

  const preload = () => {
    if (loading) return loading;

    const attempt = load();

    loading = attempt;

    void attempt.then(
      (component) => {
        loaded = component;
      },
      () => {
        loading = undefined;
      },
    );

    return attempt;
  };

  function Suspending(props: P) {
    return createElement(loaded ?? use(preload()), props);
  }

  function Component(props: P) {
    return createElement(
      Suspense,
      { fallback: null },
      createElement(Suspending, props),
    );
  }

  return { Component, Suspending, preload };
}
