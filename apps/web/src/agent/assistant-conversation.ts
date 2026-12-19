import { Chat } from "@ai-sdk/react";
import { APICallError, DefaultChatTransport } from "ai";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { takeHumanCheck } from "@/wallet/human-check";
import { sessionLapse } from "@/wallet/session-lapse";

import { type AgentMessage, answersComplete } from "./agent-message";
import { humanCheckHeader, walletHeader } from "./agent-turn";

const compressAt = 1024;

const sendTurn = async (url: RequestInfo | URL, init?: RequestInit) => {
  if (
    !Predicate.isString(init?.body) ||
    init.body.length < compressAt ||
    !("CompressionStream" in globalThis)
  )
    return fetch(url, init);

  const body = new Blob([init.body]);

  const compressed = await new Response(
    body.stream().pipeThrough(new CompressionStream("gzip")),
  ).blob();

  if (compressed.size >= body.size) return fetch(url, init);

  const headers = new Headers(init.headers);

  headers.set("Content-Encoding", "gzip");

  return fetch(url, { ...init, headers, body: compressed });
};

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
    transport: new DefaultChatTransport({
      api: "/api/agent",
      headers,
      prepareSendMessagesRequest: ({ messages }) => ({
        body: {
          messages: messages.map(({ role, parts }) => ({ role, parts })),
        },
      }),
      fetch: Object.assign(sendTurn, { preconnect: fetch.preconnect }),
    }),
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
