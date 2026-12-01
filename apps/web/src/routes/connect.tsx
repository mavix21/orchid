import { createFileRoute } from "@tanstack/react-router";

import { PasskeyBrowserGate } from "@/browser/passkey-browser-gate";
import { ConsentScreen } from "@/connect/consent-screen";

export const Route = createFileRoute("/connect")({
  component: () => (
    <PasskeyBrowserGate>
      <ConsentScreen />
    </PasskeyBrowserGate>
  ),
});
