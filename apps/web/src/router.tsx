import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { startWebAnalytics } from "./browser/web-analytics";
import { rememberViewerTimeZone } from "./locale/format";
import { registerSenderLanguageInBrowser } from "./locale/sender-language";
import { walletClient } from "./wallet";
import { routeTree } from "./routeTree.gen";

const registerSenderLanguage = createIsomorphicFn().client(
  registerSenderLanguageInBrowser,
);

registerSenderLanguage();

const countVisitors = createIsomorphicFn().client(startWebAnalytics);

countVisitors();

rememberViewerTimeZone();

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    context: { walletClient },

    scrollRestoration: true,
    scrollToTopSelectors: ['[data-scroll-restoration-id="wallet-panel"]'],
    getScrollRestorationKey: (location) =>
      location.state.__TSR_key ?? location.pathname,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
    defaultGcTime: 30 * 60_000,
  });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
