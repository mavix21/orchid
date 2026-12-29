import { useRef, useState } from "react";
import { ArrowUpDownIcon } from "lucide-react";
import { Button } from "@workspace/ui/components/button";
import { FieldError } from "@workspace/ui/components/field";
import { cn } from "@workspace/ui/lib/utils";
import {
  type Asset,
  type DollarPrices,
  type PositiveAmount,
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

type Side = "source" | "destination";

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
    return { ...entry, source: entry.destination, destination: entry.source };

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
  onReview: (input: PositiveAmount) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [picking, setPicking] = useState<{ side: Side; open: boolean }>();
  const [flipped, setFlipped] = useState(false);

  const { source, destination, amount } = entry;
  const precision = precisionOf(source);
  const spendable = spendableOf(balances, source);
  const input = parseAmount(amount, precision);
  const overspends = Option.exists(input, (spent) => spent > spendable);

  const shownProblem = overspends
    ? Option.some(m.exchange_insufficient())
    : problem;

  const estimate = Option.flatMap(input, (spent) =>
    estimatedReceipt(spent, source, destination, prices),
  );

  const estimateLabel = Option.match(estimate, {
    onNone: () => "0",
    onSome: (received) => formatAmount(received, precisionOf(destination)),
  });

  const type = (typed: string) => {
    if (!quoting)
      onEdit({ ...entry, amount: typedAmount(amount, typed, precision) });
  };

  const flip = () => {
    setFlipped(!flipped);
    onEdit({
      source: destination,
      destination: source,
      amount: Option.isSome(estimate) ? estimateLabel : amount,
    });
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (Option.isSome(input) && !overspends) onReview(input.value);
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
                  htmlFor="exchange-amount"
                  className="text-label text-muted-foreground"
                >
                  {m.exchange_give()}
                </label>
              }
              action={
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={quoting || spendable === 0n}
                  onClick={() => type(formatAmount(spendable, precision))}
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
              <div
                className={cn(
                  "flex min-w-0 flex-1 items-baseline font-display",
                  figureSize(amount, source),
                )}
              >
                {sameAsset(source, baseAsset) ? (
                  <span
                    aria-hidden="true"
                    className={cn(amount === "" && "text-muted-foreground")}
                  >
                    $
                  </span>
                ) : null}
                <input
                  id="exchange-amount"
                  data-testid="exchange-amount"
                  ref={field}
                  value={amount}
                  onChange={(event) => type(event.target.value)}
                  readOnly={quoting}
                  inputMode="none"
                  autoComplete="off"
                  autoFocus
                  placeholder="0"
                  aria-invalid={Option.isSome(shownProblem) ? true : undefined}
                  aria-describedby={
                    Option.isSome(shownProblem) ? "exchange-problem" : undefined
                  }
                  className="w-full min-w-0 bg-transparent caret-primary outline-none placeholder:text-muted-foreground"
                />
              </div>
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
                <p className="text-label text-muted-foreground">
                  {m.exchange_get_about()}
                </p>
              }
              footer={
                <p className="text-body text-muted-foreground">
                  {m.exchange_price_note()}
                </p>
              }
            >
              <p
                className={cn(
                  "min-w-0 flex-1 truncate font-display",
                  figureSize(estimateLabel, destination),
                  Option.isNone(estimate) && "text-muted-foreground",
                )}
                data-testid="exchange-estimate"
              >
                {sameAsset(destination, baseAsset) ? "$" : null}
                {estimateLabel}
              </p>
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
        <AmountKeys
          onKey={(key) => type(`${amount}${key}`)}
          onDelete={() => type(amount.slice(0, -1))}
        />
      </main>
      <ScreenActions>
        <Button
          className="w-full"
          type="submit"
          data-testid="review-exchange"
          disabled={quoting || Option.isNone(input) || overspends}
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
            onEdit(chosen(entry, picking.side, asset));
          }}
        />
      ) : null}
    </form>
  );
}
