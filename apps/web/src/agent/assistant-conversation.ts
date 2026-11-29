import { Chat } from "@ai-sdk/react";
import { APICallError, DefaultChatTransport } from "ai";
import * as Option from "effect/Option";

import { takeHumanCheck } from "@/wallet/human-check";
import { sessionLapse } from "@/wallet/session-lapse";

import { type AgentMessage, answersComplete } from "./agent-message";
import { humanCheckHeader, walletHeader } from "./agent-turn";

const conversations = new Map<string, Chat<AgentMessage>>();

export const refusalStatusOf = (error: Error) =>
  APICallError.isInstance(error) ? error.statusCode : undefined;

export const conversationOf = (address: string) => {
  const open = conversations.get(address);

  if (open !== undefined) return open;

  let vouched = false;

  const headers = async (): Promise<Record<string, string>> => {
    if (vouched) return { [walletHeader]: address };

    return Option.match(await takeHumanCheck(), {
      onNone: () => ({ [walletHeader]: address }),
      onSome: (token) => ({
        [walletHeader]: address,
        [humanCheckHeader]: token,
      }),
    });
  };

  const started = new Chat<AgentMessage>({
    transport: new DefaultChatTransport({ api: "/api/agent", headers }),
    sendAutomaticallyWhen: ({ messages }) => answersComplete(messages),
    onFinish: ({ isError }) => {
      if (!isError) vouched = true;
    },
    onError: (error) => {
      if (refusalStatusOf(error) === 401) sessionLapse.note();
    },
  });

  conversations.set(address, started);

  return started;
};
