import { ArrowLeftRightIcon } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import {
  type Balance,
  type DollarPrices,
  baseAsset,
  isSwappable,
  sameAsset,
} from "@workspace/wallet";
import * as Option from "effect/Option";

import { DollarFigure } from "@/components/dollar-figure";
import { TokenIcon } from "@/components/token-icon";
import { HomeCard } from "@/home/home-card";
import { amountLabel } from "@/send/money";
import { m } from "@/paraglide/messages";
import { dollarsLabel, dollarsOf, estimatedTotal } from "./exchange-rates";
import { SolesEstimate } from "./soles-estimate";

export function PortfolioView({
  balances,
  prices,
}: {
  balances: ReadonlyArray<Balance>;
  prices: DollarPrices;
}) {
  const total = estimatedTotal(balances, prices);
  const held = balances.filter(({ amount }) => amount > 0n);

  return (
    <>
      <HomeCard view="portfolio">
        <div className="flex flex-col gap-1 pb-2">
          <DollarFigure
            dollars={total}
            className="text-display"
            data-testid="portfolio-total"
          />
          <SolesEstimate dollars={total} prices={prices} />
        </div>
      </HomeCard>
      {held.length === 0 ? null : (
        <section
          aria-labelledby="currencies-title"
          className="flex flex-col gap-4 pt-2"
        >
          <h2 id="currencies-title" className="text-label-lg">
            {m.portfolio_currencies()}
          </h2>
          <ul className="flex flex-col gap-3">
            {held.map((balance) => (
              <CurrencyCard
                key={balance.asset.id}
                balance={balance}
                prices={prices}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function CurrencyCard({
  balance,
  prices,
}: {
  balance: Balance;
  prices: DollarPrices;
}) {
  const { asset, amount } = balance;
  const isDollars = sameAsset(asset, baseAsset);

  return (
    <li
      data-testid="held-currency"
      data-asset={asset.id}
      className="flex flex-wrap items-center gap-3 rounded-lg bg-card p-4"
    >
      <TokenIcon asset={asset} size="lg" />
      <div className="flex flex-1 flex-col gap-1">
        <p className="text-label font-semibold">
          {isDollars ? m.portfolio_dollars() : asset.code}
        </p>
        {isDollars ? (
          <p className="text-caption text-muted-foreground">{asset.code}</p>
        ) : null}
      </div>
      <div className="flex flex-col items-end gap-1">
        <p className="text-label-lg tabular-nums">
          {isDollars ? dollarsLabel(amount) : amountLabel(amount, asset)}
        </p>
        {isDollars
          ? null
          : Option.match(dollarsOf(balance, prices), {
              onNone: () => null,
              onSome: (dollars) => (
                <p className="text-caption text-muted-foreground tabular-nums">
                  ≈ {dollarsLabel(dollars)}
                </p>
              ),
            })}
      </div>
      {isSwappable(asset) ? (
        <Button
          size="sm"
          variant="secondary"
          className="w-full"
          nativeButton={false}
          render={
            <Link
              to="/exchange"
              search={{ from: asset.id }}
              aria-label={m.portfolio_exchange_label({
                asset: isDollars ? m.portfolio_dollars() : asset.code,
              })}
              data-testid="exchange-currency"
            />
          }
        >
          <ArrowLeftRightIcon />
          {m.exchange_action()}
        </Button>
      ) : null}
    </li>
  );
}
