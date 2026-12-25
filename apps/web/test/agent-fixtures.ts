import { Keypair } from "@stellar/stellar-sdk";
import {
  AccountAddress,
  Asset,
  ExternalRecipient,
  Failed,
  PositiveAmount,
  SentActivity,
  TransferId,
  UsernameRecipient,
  baseAsset,
} from "@workspace/wallet";
import type { AgentWallet } from "@workspace/wallet/server";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type * as Response from "effect/ai/Response";

import { TurnGate, TurnMeter } from "../src/agent/agent-admission.server";
import { BoundWallet } from "../src/agent/operations/bound-wallet.server";
import {
  ana,
  balanceOf,
  holder,
  ledgerWallet,
  openLinkOf,
} from "./agent-eval-ledger";

const addressOf = () =>
  Schema.decodeSync(AccountAddress)(Keypair.random().publicKey());

export const holderAddress = holder.address;

export { ana };

const exchangeAddress = addressOf();
const otherExchangeAddress = addressOf();

export const exchange = new ExternalRecipient({ address: exchangeAddress });

export const otherExchange = new ExternalRecipient({
  address: otherExchangeAddress,
});

export const unheldAsset = Asset.make({
  id: Schema.decodeSync(Asset.fields.id)(`EURC:${addressOf()}`),
  code: Schema.decodeSync(Asset.fields.code)("EURC"),
});

export const openLink = openLinkOf("5", "ab");

export const failedPayment = new SentActivity({
  id: Schema.decodeSync(TransferId)(crypto.randomUUID()),
  createdAt: DateTime.makeUnsafe(0),
  receipt: new Failed({
    id: Schema.decodeSync(TransferId)(crypto.randomUUID()),
    to: UsernameRecipient.make({ value: ana.username }),
    recipient: ana,
    asset: baseAsset,
    amount: Schema.decodeSync(PositiveAmount)("10000000"),
    reason: "rejected",
  }),
});

export const fakeWallet = ledgerWallet({
  balances: [balanceOf("20")],
  directory: [holder, ana],
  exchanges: [exchangeAddress, otherExchangeAddress].map((address) => ({
    name: "Binance",
    address,
  })),
  links: [openLink],
  activity: [],
});

export const sessionWallet = (overrides: Partial<AgentWallet> = {}) =>
  Layer.succeed(BoundWallet, { ...fakeWallet, ...overrides });

export const openGate = (meter: Partial<TurnMeter["Service"]> = {}) =>
  Layer.succeed(TurnGate, {
    admit: () =>
      Effect.succeed(
        Context.make(BoundWallet, fakeWallet).pipe(
          Context.add(TurnMeter, {
            record: () => Effect.void,
            failed: Effect.void,
            completed: Effect.void,
            ...meter,
          }),
        ),
      ),
  });

export const finished = (
  reason: "tool-calls" | "stop" | "content-filter",
): Response.StreamPartEncoded => ({
  type: "finish",
  reason,
  usage: { inputTokens: {}, outputTokens: {} },
});

export const said = (
  text: string,
): ReadonlyArray<Response.StreamPartEncoded> => [
  { type: "text-start", id: "reply" },
  { type: "text-delta", id: "reply", delta: text },
  { type: "text-end", id: "reply" },
  finished("stop"),
];

export const toolCall = (
  id: string,
  name: string,
  params: Schema.Json,
): ReadonlyArray<Response.StreamPartEncoded> => [
  { type: "tool-call", id, name, params },
  finished("tool-calls"),
];
