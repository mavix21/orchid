import { type ComponentType, Suspense, createElement, lazy } from "react";

export interface Deferred<P extends object> {
  readonly Component: ComponentType<P>;
  readonly preload: () => Promise<ComponentType<P>>;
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

  const Lazy = lazy(() =>
    preload().then((component) => ({ default: component })),
  );

  function Component(props: P) {
    return loaded
      ? createElement(loaded, props)
      : createElement(Suspense, { fallback: null }, createElement(Lazy, props));
  }

  return { Component, preload };
}
