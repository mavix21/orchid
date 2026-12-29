import {
  ArrowDownLeftIcon,
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  ChevronLeftIcon,
} from "lucide-react";
import { Link, Navigate, createFileRoute } from "@tanstack/react-router";
import { cn } from "@workspace/ui/lib/utils";
import { Skeleton } from "@workspace/ui/components/skeleton";
import {
  type Asset,
  type Balance,
  type DollarPrices,
  baseAsset,
  formatAmount,
  isSwappable,
  nativeAsset,
  precisionOf,
  sameAsset,
} from "@workspace/wallet";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { RecentActivity } from "@/activity/recent-activity";
import { ActionTile } from "@/components/action-tile";
import { OrchidBloom } from "@/components/orchid-bloom";
import { Screen } from "@/components/screen";
import { TokenIcon } from "@/components/token-icon";
import { TopNav } from "@/components/top-nav";
import { currencyName, moneyLabel } from "@/exchange/exchange-money";
import { readHome, useHomeRead } from "@/home/home-read";
import { portfolioSearch } from "@/home/home-view";
import { dollarsLabel, dollarsOf } from "@/portfolio/exchange-rates";
import { LumenHistory } from "@/portfolio/lumen-history";
import { SolesEstimate } from "@/portfolio/soles-estimate";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/_wallet/asset/$asset")({
  ssr: false,
  pendingMs: 0,
  pendingComponent: AssetLoading,
  preload: false,
  gcTime: 0,
  loader: ({ cause }) => readHome(cause === "stay"),
  component: AssetScreen,
});

type AssetKind = "stablecoin" | "crypto" | "fiat" | "other";

const kindOf = (asset: Asset): AssetKind => {
  if (sameAsset(asset, baseAsset)) return "stablecoin";

  return sameAsset(asset, nativeAsset) ? "crypto" : "other";
};

function AssetFrame({ children }: { children: React.ReactNode }) {
  return (
    <Screen>
      <TopNav
        title={m.nav_portfolio()}
        label={m.common_back()}
        icon={<ChevronLeftIcon absoluteStrokeWidth />}
        link={<Link to="/home" search={portfolioSearch} />}
      />
      <main className="flex flex-col gap-6 px-5 pt-2 pb-safe">{children}</main>
    </Screen>
  );
}

function AssetLoading() {
  const { asset } = Route.useParams();

  return (
    <AssetFrame>
      <Skeleton variant="tile" className="h-71.5 w-full" />
      {asset === nativeAsset.id ? (
        <Skeleton variant="tile" className="h-64 w-full" />
      ) : null}
      <Skeleton className="h-6 w-28" />
    </AssetFrame>
  );
}

function AssetScreen() {
  const { asset } = Route.useParams();
  const home = useHomeRead(Route.id, Route.useLoaderData());

  if (Option.isNone(home)) return <AssetLoading />;

  const { overview, activity, prices } = home.value;

  const balance = Predicate.isTagged(overview, "Holding")
    ? overview.balances.find((held) => held.asset.id === asset)
    : undefined;

  if (!balance) return <Navigate to="/home" search={portfolioSearch} replace />;

  const kind = kindOf(balance.asset);

  return (
    <AssetFrame>
      <AssetCard balance={balance} prices={prices} kind={kind} />
      {kind === "crypto" ? <LumenHistory /> : null}
      <RecentActivity key={asset} activity={activity} asset={balance.asset} />
    </AssetFrame>
  );
}

function AssetCard({
  balance,
  prices,
  kind,
}: {
  balance: Balance;
  prices: DollarPrices;
  kind: AssetKind;
}) {
  const { asset, amount } = balance;

  const figure =
    kind === "stablecoin"
      ? moneyLabel(amount, asset)
      : formatAmount(amount, precisionOf(asset));

  const [whole, fraction] = figure.split(".");

  return (
    <section className="relative flex flex-col gap-5 overflow-hidden rounded-4xl bg-card p-4.5">
      <OrchidBloom
        motion="rest"
        className="pointer-events-none absolute -top-12 -right-10 size-44 rotate-12 opacity-15"
      />
      <div className="relative flex items-center gap-3">
        <TokenIcon asset={asset} size="lg" />
        <h1 className="text-label-lg">{currencyName(asset)}</h1>
        {kind === "stablecoin" ? (
          <span className="text-label text-muted-foreground">{asset.code}</span>
        ) : null}
      </div>
      <div className="relative flex flex-col gap-1">
        <div className="flex min-h-15 items-center">
          <p
            className={cn(
              "font-display wrap-anywhere",
              figure.length > 13
                ? "text-label-lg"
                : figure.length > 8
                  ? "text-h2"
                  : figure.length > 6
                    ? "text-h1 min-[380px]:text-display"
                    : "text-display",
            )}
          >
            {whole}
            {fraction ? (
              <span className="text-muted-foreground">.{fraction}</span>
            ) : null}
          </p>
        </div>
        <div className="min-h-5.5 text-body text-muted-foreground">
          {kind === "stablecoin" ? (
            <SolesEstimate dollars={amount} prices={prices} />
          ) : (
            Option.match(dollarsOf(balance, prices), {
              onNone: () => null,
              onSome: (dollars) => `≈ ${dollarsLabel(dollars)}`,
            })
          )}
        </div>
      </div>
      {kind !== "fiat" ? (
        <div className="flex gap-2">
          <ActionTile
            label={m.nav_receive()}
            icon={<ArrowDownLeftIcon />}
            render={<Link to="/receive" />}
          />
          {isSwappable(asset) ? (
            <ActionTile
              label={m.exchange_action()}
              icon={<ArrowLeftRightIcon />}
              render={
                <Link
                  to="/exchange"
                  search={{ source: asset.id }}
                  data-testid="open-exchange"
                />
              }
            />
          ) : null}
          <ActionTile
            label={m.common_send()}
            icon={<ArrowUpRightIcon />}
            render={<Link to="/send/$asset" params={{ asset: asset.id }} />}
          />
        </div>
      ) : null}
    </section>
  );
}
