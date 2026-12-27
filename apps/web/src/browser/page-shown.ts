import { useSyncExternalStore } from "react";

const watchPage = (onChange: () => void) => {
  document.addEventListener("visibilitychange", onChange);

  return () => document.removeEventListener("visibilitychange", onChange);
};

const pageShown = () => document.visibilityState === "visible";

const hiddenOnServer = () => false;

export const usePageShown = () =>
  useSyncExternalStore(watchPage, pageShown, hiddenOnServer);
