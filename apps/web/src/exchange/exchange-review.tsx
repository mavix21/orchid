import { useEffect, useEffectEvent, useState } from "react";
import { ArrowDownIcon } from "lucide-react";
import { Button } from "@workspace/ui/components/button";
import { cn } from "@workspace/ui/lib/utils";
import {
  type Asset,
  type SwapDraft,
  currentUntil,
  formatAmount,
  precisionOf,
} from "@workspace/wallet";
import * as Match from "effect/Match";
import type * as Option from "effect/Option";

import { ScreenActions, ScreenProblem } from "@/components/screen";
import { TokenIcon } from "@/components/token-icon";
import { ReviewRow } from "@/send/payment-review";
import { m } from "@/paraglide/messages";

import { exactMoneyLabel, moneyLabel, rateLabel } from "./exchange-money";
import type { ExchangeStep } from "./exchange-step";
import { PricePetals } from "./price-petals";

type Reviewed = Extract<ExchangeStep, { readonly _tag: "Reviewed" }>;

const remainingMillis = (draft: SwapDraft) =>
  Math.max(0, currentUntil({ draft }) - Date.now());

const longestHeadlineAmount = 12;

function ReviewedAmount({
  label,
  shown,
  asset,
}: {
  label: string;
  shown: string;
  asset: Asset;
}) {
  return (
    <div className="flex items-center gap-3">
      <TokenIcon asset={asset} size="lg" />
      <div className="flex min-w-0 flex-col">
        <p className="text-label text-muted-foreground">{label}</p>
        <p
          className={cn(
            "font-display",
            shown.length > longestHeadlineAmount ? "text-h2" : "text-h1",
          )}
        >
          {shown}
        </p>
      </div>
    </div>
  );
}

export function ExchangeReviewScreen({
  draft,
  standing,
  renewed,
  problem,
  onLapse,
  onConfirm,
  onRefresh,
  onEdit,
}: {
  draft: SwapDraft;
  standing: Reviewed["standing"];
  renewed: boolean;
  problem: Option.Option<string>;
  onLapse: () => void;
  onConfirm: () => void;
  onRefresh: () => void;
  onEdit: () => void;
}) {
  const { terms } = draft;
  const receive = terms.sendMax !== undefined;
  const [lastsMillis] = useState(() => remainingMillis(draft));
  const lapse = useEffectEvent(onLapse);
  const lapsed = standing === "lapsed" || standing === "renewing";

  useEffect(() => {
    if (standing !== "current") return;

    const timer = setTimeout(lapse, remainingMillis(draft));

    return () => clearTimeout(timer);
  }, [draft, standing]);

  return (
    <>
      <main
        className="flex flex-1 flex-col gap-4 px-5 pt-2"
        data-testid="exchange-review"
        data-standing={standing}
        data-route={terms.route}
      >
        <h1 className="sr-only">{m.exchange_review_title()}</h1>
        {renewed && !lapsed ? (
          <p
            role="status"
            data-testid="price-renewed"
            className="rounded-lg bg-accent px-4 py-3 text-label text-accent-foreground"
          >
            {m.exchange_price_renewed()}
          </p>
        ) : null}
        <section className="flex flex-col gap-3 rounded-4xl border border-surface-border bg-surface p-4.5">
          <ReviewedAmount
            label={receive ? m.exchange_give_about() : m.exchange_give()}
            shown={exactMoneyLabel(terms.input, terms.source)}
            asset={terms.source}
          />
          <span className="grid w-10 place-items-center text-icon-accent">
            <ArrowDownIcon absoluteStrokeWidth className="size-5" />
          </span>
          <ReviewedAmount
            label={receive ? m.exchange_get() : m.exchange_get_about()}
            shown={
              receive
                ? exactMoneyLabel(terms.netOutput, terms.destination)
                : moneyLabel(terms.netOutput, terms.destination)
            }
            asset={terms.destination}
          />
        </section>
        <dl
          aria-label={m.exchange_review_summary()}
          className="flex flex-col divide-y divide-border rounded-4xl border border-surface-border bg-surface px-4.5"
          data-testid="exchange-summary"
          data-source={terms.source.id}
          data-destination={terms.destination.id}
          data-input={formatAmount(terms.input, precisionOf(terms.source))}
          data-minimum={formatAmount(
            terms.minimum,
            precisionOf(terms.destination),
          )}
        >
          {terms.sendMax !== undefined ? (
            <ReviewRow label={m.exchange_maximum()}>
              {exactMoneyLabel(terms.sendMax, terms.source)}
            </ReviewRow>
          ) : (
            <ReviewRow label={m.exchange_minimum()}>
              {moneyLabel(terms.minimum, terms.destination)}
            </ReviewRow>
          )}
          <ReviewRow label={m.exchange_rate()}>{rateLabel(terms)}</ReviewRow>
          <ReviewRow label={m.exchange_commission()}>
            {m.common_free()}
          </ReviewRow>
          <ReviewRow label={m.exchange_network_fee()}>
            {m.exchange_network_fee_covered()}
          </ReviewRow>
        </dl>
        <p className="text-body text-pretty text-muted-foreground">
          {receive ? m.exchange_maximum_note() : m.exchange_minimum_note()}
        </p>
        <ScreenProblem problem={problem} />
      </main>
      <ScreenActions>
        <PricePetals lastsMillis={lastsMillis} lapsed={lapsed} />
        {Match.value(standing).pipe(
          Match.whenOr("current", "confirming", (shown) => (
            <Button
              className="w-full"
              onClick={onConfirm}
              disabled={shown === "confirming"}
              data-testid="confirm-exchange"
            >
              {shown === "confirming"
                ? m.exchange_confirming()
                : m.exchange_action()}
            </Button>
          )),
          Match.whenOr("lapsed", "renewing", (shown) => (
            <Button
              className="w-full"
              onClick={onRefresh}
              disabled={shown === "renewing"}
              data-testid="refresh-price"
            >
              {shown === "renewing"
                ? m.exchange_refreshing_price()
                : m.exchange_refresh_price()}
            </Button>
          )),
          Match.exhaustive,
        )}
        <Button
          className="w-full"
          variant="secondary"
          onClick={onEdit}
          disabled={standing === "confirming"}
          data-testid="edit-exchange"
        >
          {m.common_edit()}
        </Button>
      </ScreenActions>
    </>
  );
}
