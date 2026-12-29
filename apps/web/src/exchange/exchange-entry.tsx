import { useRef, useState } from "react";
import { ArrowUpDownIcon } from "lucide-react";
import { Button } from "@workspace/ui/components/button";
import { FieldError } from "@workspace/ui/components/field";
import { cn } from "@workspace/ui/lib/utils";
import {
  type Asset,
  type DollarPrices,
  type SwapIntent,
  type SwapBalance,
  baseAsset,
  formatAmount,
  parseAmount,
  precisionOf,
  sameAsset,
} from "@workspace/wallet";
import * as Option from "effect/Option";

import { ScreenActions } from "@/components/screen";
import { AmountKeys, typedAmount } from "@/send/amount-pad";
import { m } from "@/paraglide/messages";

import { CurrencyButton, CurrencyPicker } from "./currency-picker";
import {
  currencyName,
  estimatedReceipt,
  moneyLabel,
  spendableOf,
} from "./exchange-money";
import type { ExchangeEntry } from "./exchange-step";

type Side = ExchangeEntry["side"];

const dollarSignRoom = 2;

const figureSize = (figure: string, asset: Asset) => {
  const room =
    figure.length + (sameAsset(asset, baseAsset) ? dollarSignRoom : 0);

  if (room > 12) return "text-label-lg";

  if (room > 8) return "text-label-lg min-[380px]:text-h2";

  if (room > 6) return "text-h2 min-[380px]:text-h1";

  if (room > 5) return "text-h1 min-[380px]:text-display";

  return "text-display";
};

function MoneyCard({
  label,
  action,
  children,
  footer,
}: {
  label: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1 rounded-4xl border border-surface-border bg-surface p-4.5 first:pb-7">
      <div className="flex min-h-11 items-center justify-between gap-2">
        {label}
        {action}
      </div>
      <div className="flex h-16 items-center justify-between gap-3">
        {children}
      </div>
      <div className="min-h-5.5">{footer}</div>
    </section>
  );
}

const chosen = (
  entry: ExchangeEntry,
  side: Side,
  asset: Asset,
): ExchangeEntry => {
  const other = side === "source" ? entry.destination : entry.source;

  if (sameAsset(asset, other))
    return {
      ...entry,
      side:
        entry.amount === ""
          ? entry.side
          : entry.side === "source"
            ? "destination"
            : "source",
      source: entry.destination,
      destination: entry.source,
    };

  return { ...entry, [side]: asset };
};

export function ExchangeEntryScreen({
  entry,
  problem,
  quoting,
  balances,
  prices,
  onEdit,
  onReview,
}: {
  entry: ExchangeEntry;
  problem: Option.Option<string>;
  quoting: boolean;
  balances: ReadonlyArray<SwapBalance>;
  prices: DollarPrices;
  onEdit: (entry: ExchangeEntry) => void;
  onReview: (intent: SwapIntent) => void;
}) {
  const active = useRef(entry.side);
  const [picking, setPicking] = useState<{ side: Side; open: boolean }>();
  const [flipped, setFlipped] = useState(false);

  const { source, destination, amount } = entry;
  const receive = entry.side === "destination";
  const exact = entry[entry.side];
  const other = receive ? source : destination;
  const precision = precisionOf(exact);
  const spendable = spendableOf(balances, source);
  const entered = parseAmount(amount, precision);

  const overspends =
    !receive && Option.exists(entered, (spent) => spent > spendable);

  const shownProblem = overspends
    ? Option.some(m.exchange_insufficient())
    : problem;

  const estimate = Option.flatMap(entered, (value) =>
    estimatedReceipt(value, exact, other, prices),
  );

  const estimateLabel = Option.match(estimate, {
    onNone: () => "",
    onSome: (received) => formatAmount(received, precisionOf(other)),
  });

  const change = (side: Side, typed: string) => {
    if (quoting) return;
    active.current = side;
    const current = side === entry.side ? amount : "";
    const next = typedAmount(current, typed, precisionOf(entry[side]));

    if (typed !== "" && next === "") return;
    onEdit({ ...entry, side, amount: next });
  };

  const keypad = (key: string) => {
    const current = active.current === entry.side ? amount : "";
    change(active.current, key ? current + key : current.slice(0, -1));
  };

  const choose = (side: Side, asset: Asset) => {
    const next = chosen(entry, side, asset);
    active.current = next.side;
    onEdit(next);
  };

  const flip = () => {
    setFlipped(!flipped);
    choose("source", destination);
  };

  const field = (side: Side) => {
    const fixed = side === entry.side;
    const asset = entry[side];
    const value = fixed ? amount : estimateLabel;
    const invalid = fixed && Option.isSome(shownProblem);

    return (
      <div
        className={cn(
          "flex min-w-0 flex-1 items-baseline font-display",
          figureSize(value, asset),
        )}
      >
        {sameAsset(asset, baseAsset) ? (
          <span
            aria-hidden="true"
            className={cn(value === "" && "text-muted-foreground")}
          >
            $
          </span>
        ) : null}
        <input
          id={"exchange-" + side}
          data-testid={
            side === "source" ? "exchange-amount" : "exchange-receive"
          }
          value={value}
          onFocus={(event) => {
            active.current = side;

            if (!fixed) event.currentTarget.select();
          }}
          onClick={(event) => {
            if (!fixed) event.currentTarget.select();
          }}
          onChange={(event) => change(side, event.target.value)}
          readOnly={quoting}
          inputMode="none"
          autoComplete="off"
          autoFocus={fixed}
          placeholder="0"
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? "exchange-problem" : undefined}
          className="w-full min-w-0 bg-transparent caret-primary outline-none placeholder:text-muted-foreground"
        />
      </div>
    );
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (Option.isSome(entered) && !overspends)
      onReview(
        receive
          ? { source, destination, receive: entered.value }
          : { source, destination, input: entered.value },
      );
  };

  return (
    <form className="flex flex-1 flex-col" noValidate onSubmit={submit}>
      <main
        className="flex flex-1 flex-col justify-between gap-3 px-5 pt-2"
        data-testid="exchange-entry"
      >
        <div className="flex flex-col gap-3">
          <div className="relative flex flex-col gap-2">
            <MoneyCard
              label={
                <label
                  htmlFor="exchange-source"
                  className="text-label text-muted-foreground"
                >
                  {receive ? m.exchange_give_about() : m.exchange_give()}
                </label>
              }
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={quoting || spendable === 0n}
                  onClick={() =>
                    change(
                      "source",
                      formatAmount(spendable, precisionOf(source)),
                    )
                  }
                  data-testid="use-all"
                >
                  {m.send_use_all()}
                </Button>
              }
              footer={
                Option.isSome(shownProblem) ? (
                  <FieldError
                    id="exchange-problem"
                    data-testid="exchange-problem"
                  >
                    {shownProblem.value}
                  </FieldError>
                ) : (
                  <p className="text-body text-muted-foreground">
                    {m.send_amount_available({
                      amount: moneyLabel(spendable, source),
                    })}
                  </p>
                )
              }
            >
              {field("source")}
              <CurrencyButton
                asset={source}
                label={m.exchange_choose_source_label({
                  asset: currencyName(source),
                })}
                disabled={quoting}
                onClick={() => setPicking({ side: "source", open: true })}
                data-testid="choose-source"
              />
            </MoneyCard>
            <MoneyCard
              label={
                <label
                  htmlFor="exchange-destination"
                  className="text-label text-muted-foreground"
                >
                  {receive ? m.exchange_get() : m.exchange_get_about()}
                </label>
              }
              footer={
                <p className="text-body text-muted-foreground">
                  {m.exchange_price_note()}
                </p>
              }
            >
              {field("destination")}
              <CurrencyButton
                asset={destination}
                label={m.exchange_choose_destination_label({
                  asset: currencyName(destination),
                })}
                disabled={quoting}
                onClick={() => setPicking({ side: "destination", open: true })}
                data-testid="choose-destination"
              />
            </MoneyCard>
            <button
              type="button"
              aria-label={m.exchange_flip()}
              data-testid="flip-exchange"
              disabled={quoting}
              onClick={flip}
              className="absolute top-1/2 left-1/2 grid size-12 -translate-1/2 place-items-center rounded-full bg-action text-action-foreground ring-6 ring-cutout transition duration-150 ease-out outline-none hover:bg-action-pressed focus-visible:ring-ring/50 active:scale-97 active:bg-action-pressed"
            >
              <ArrowUpDownIcon
                absoluteStrokeWidth
                className={cn(
                  "size-5 transition-transform duration-300 ease-(--ease-in-out-cubic) motion-reduce:transition-none",
                  flipped && "rotate-180",
                )}
              />
            </button>
          </div>
        </div>
        <AmountKeys onKey={keypad} onDelete={() => keypad("")} />
      </main>
      <ScreenActions>
        <Button
          className="w-full"
          type="submit"
          data-testid="review-exchange"
          disabled={quoting || Option.isNone(entered) || overspends}
        >
          {quoting ? m.exchange_quoting() : m.common_review()}
        </Button>
      </ScreenActions>
      {picking ? (
        <CurrencyPicker
          open={picking.open}
          title={
            picking.side === "source"
              ? m.exchange_choose_source()
              : m.exchange_choose_destination()
          }
          balances={balances}
          onOpenChange={(open) => setPicking({ ...picking, open })}
          onChoose={(asset) => {
            setPicking({ ...picking, open: false });
            choose(picking.side, asset);
          }}
        />
      ) : null}
    </form>
  );
}
