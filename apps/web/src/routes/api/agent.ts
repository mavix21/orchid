import { createFileRoute } from "@tanstack/react-router";

import { answerAgent } from "@/agent/worker-agent.server";

export const Route = createFileRoute("/api/agent")({
  server: { handlers: { POST: ({ request }) => answerAgent(request) } },
});
