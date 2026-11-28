import { Chat } from "@ai-sdk/react";
import { APICallError, DefaultChatTransport } from "ai";

import { sessionLapse } from "@/wallet/session-lapse";

import { type AgentMessage, answersComplete } from "./agent-message";
import { walletHeader } from "./agent-turn";

const conversations = new Map<string, Chat<AgentMessage>>();

export const refusalStatusOf = (error: Error) =>
  APICallError.isInstance(error) ? error.statusCode : undefined;

export const conversationOf = (address: string) => {
  const open = conversations.get(address);

  if (open !== undefined) return open;

  const started = new Chat<AgentMessage>({
    transport: new DefaultChatTransport({
      api: "/api/agent",
      headers: { [walletHeader]: address },
    }),
    sendAutomaticallyWhen: ({ messages }) => answersComplete(messages),
    onError: (error) => {
      if (refusalStatusOf(error) === 401) sessionLapse.note();
    },
  });

  conversations.set(address, started);

  return started;
};
