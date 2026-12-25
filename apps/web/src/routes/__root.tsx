import {
  HeadContent,
  ScriptOnce,
  Scripts,
  createRootRouteWithContext,
} from "@tanstack/react-router";
import type { WalletClient } from "@workspace/wallet";

import fonts from "@workspace/ui/fonts.css?url";
import appCss from "@workspace/ui/globals.css?url";
import { Screen, ScreenNote, ScreenStatus } from "@/components/screen";
import { ThemeProvider } from "@/components/theme-provider";
import { getLocale } from "@/paraglide/runtime";
import { m } from "@/paraglide/messages";

export const Route = createRootRouteWithContext<{
  walletClient: WalletClient;
}>()({
  head: () => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      {
        name: "referrer",
        content: "no-referrer",
      },
      {
        title: "Orchid",
      },
    ],
    links: [
      { rel: "icon", href: "/favicon.ico", sizes: "16x16 24x24 32x32 64x64" },
      {
        rel: "icon",
        href: "/favicon.svg",
        type: "image/svg+xml",
        sizes: "any",
      },
      {
        rel: "apple-touch-icon",
        href: "/apple-touch-icon.png",
        sizes: "180x180",
      },
      { rel: "manifest", href: "/site.webmanifest" },
      { rel: "stylesheet", href: fonts },
      {
        rel: "stylesheet",
        href: appCss,
      },
    ],
  }),
  notFoundComponent: () => (
    <Screen>
      <ScreenStatus title="404">
        <ScreenNote>{m.not_found_note()}</ScreenNote>
      </ScreenStatus>
    </Screen>
  ),
  shellComponent: RootDocument,
});

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang={getLocale()} suppressHydrationWarning>
      <head>
        <HeadContent />
        <ScriptOnce>
          {`Promise.allSettled([document.fonts.load('1em "Geist Variable"'),document.fonts.load('1em "Bricolage Grotesque Variable"')])`}
        </ScriptOnce>
      </head>
      <body>
        <ThemeProvider defaultTheme="system" storageKey="theme">
          {children}
        </ThemeProvider>
        <Scripts />
      </body>
    </html>
  );
}
