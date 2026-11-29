import { Navigate, createFileRoute } from "@tanstack/react-router";
import * as Match from "effect/Match";

import { AssistantChat } from "@/agent/assistant-chat";
import { AssistantUnavailable } from "@/agent/assistant-unavailable";
import { shownOverview } from "@/wallet/shown-overview";

export const Route = createFileRoute("/_wallet/_app/assistant")({
  ssr: false,
  loader: async ({ context }) => ({
    overview: shownOverview(await context.walletClient.overview()),
  }),
  component: AssistantScreen,
});

function AssistantScreen() {
  const { overview } = Route.useLoaderData();

  return Match.value(overview).pipe(
    Match.tag("Holding", (holding) => <AssistantChat holding={holding} />),
    Match.tag("NeedsReopening", () => <Navigate to="/home" replace />),
    Match.orElse((unavailable) => (
      <AssistantUnavailable overview={unavailable} />
    )),
  );
}
