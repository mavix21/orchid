import { Bubble, BubbleContent } from "@workspace/ui/components/bubble";
import { baseAsset } from "@workspace/wallet";
import * as Match from "effect/Match";
import * as Predicate from "effect/Predicate";

import { dayAndTime } from "@/locale/format";
import { m } from "@/paraglide/messages";
import { type AgentPart, type AssetView, clientTools } from "./agent-message";
import { recipientLabel, refusalTextOf, riskText } from "./agent-parts";

type Payment = Extract<
  AgentPart,
  {
    type: "tool-recent_activity";
    state: "output-available";
  }
>["output"]["entries"][number];

const amountOf = ({ amount, asset }: { amount: string; asset: AssetView }) =>
  asset.id === baseAsset.id ? `$${amount}` : `${amount} ${asset.code}`;

const statusOf = ({ direction, status }: Payment) =>
  Match.value(status).pipe(
    Match.when("pending", m.activity_sending),
    Match.when("settled", () =>
      direction === "sent" ? m.send_sent() : m.agent_received(),
    ),
    Match.when("failed", m.activity_not_sent),
    Match.when("claimed", m.activity_link_claimed_someone),
    Match.when("taken_back", () =>
      direction === "sent"
        ? m.activity_returned()
        : m.activity_sender_took_back(),
    ),
    Match.when("awaiting_acceptance", m.activity_awaiting_acceptance),
    Match.exhaustive,
  );

const paymentOf = (entry: Payment) => {
  const who = Match.value(entry.counterpart).pipe(
    Match.when({ _tag: "Wallet" }, ({ username }) => `@${username}`),
    Match.when({ _tag: "PaymentLink" }, () => m.activity_payment_link()),
    Match.orElse(() => m.agent_external_recipient()),
  );

  return `${statusOf(entry)} · ${amountOf(entry)} · ${who} · ${dayAndTime(new Date(entry.at))}`;
};

const linesOf = (part: AgentPart): ReadonlyArray<string> => {
  if (part.type === "data-scope") return [m.agent_scope()];

  if (!("state" in part)) return [];

  if (part.state === "output-error")
    return [refusalTextOf(part.errorText, m.agent_read_failed)];

  if (part.state !== "output-available") return [];

  return Match.value(part).pipe(
    Match.when({ type: "tool-wallet_overview" }, ({ output }) => [
      m.agent_balance({ username: output.username }),
      ...(output.balances.length === 0
        ? ["$0"]
        : output.balances.map(amountOf)),
    ]),
    Match.when({ type: "tool-recent_activity" }, ({ output }) =>
      output.entries.length === 0
        ? [m.activity_empty()]
        : output.entries.map(paymentOf),
    ),
    Match.when({ type: "tool-payment_links" }, ({ output }) =>
      output.open.length === 0
        ? [m.links_none()]
        : [
            m.links_open_title(),
            ...output.open.map(
              (link) =>
                `${amountOf(link)} · ${dayAndTime(new Date(link.createdAt))}`,
            ),
          ],
    ),
    Match.when({ type: "tool-check_recipient" }, ({ output }) => [
      `${m.agent_recipient()} · ${recipientLabel(output)}`,
      ...(Predicate.isTagged(output, "External") && output.memoRequired
        ? [m.send_memo_required()]
        : []),
    ]),
    Match.when({ type: "tool-assess_transfer" }, ({ output }) => [
      m.agent_check({
        amount: amountOf(output),
        recipient: recipientLabel(output.recipient),
      }),
      ...output.risks.map((risk) => riskText[risk]()),
    ]),
    Match.orElse(() => []),
  );
};

export function WillowReply({ parts }: { parts: ReadonlyArray<AgentPart> }) {
  const lastAnswer = parts
    .map(
      (part) =>
        clientTools.has(part.type) &&
        "state" in part &&
        part.state === "output-available",
    )
    .lastIndexOf(true);

  const reply = parts.slice(lastAnswer + 1);

  if (
    reply.some(
      ({ type }) => type.startsWith("tool-propose_") || clientTools.has(type),
    )
  )
    return null;

  const lines = reply.flatMap(linesOf);

  return lines.length === 0 ? null : (
    <Bubble variant="muted">
      <BubbleContent>
        {lines.map((line, index) => (
          <p key={index}>{line}</p>
        ))}
      </BubbleContent>
    </Bubble>
  );
}
