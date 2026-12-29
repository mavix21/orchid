import { XIcon } from "lucide-react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Skeleton } from "@workspace/ui/components/skeleton";
import {
  AssetId,
  type SwapBalance,
  type SwapFundsOutcome,
  type SwapFunds,
  baseAsset,
  nativeAsset,
  sameAsset,
} from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { LoadFailure } from "@/components/load-failure";
import { Screen } from "@/components/screen";
import { TopNav } from "@/components/top-nav";
import { ExchangeFlow } from "@/exchange/exchange-flow";
import { type ExchangeEntry, entryOfTerms } from "@/exchange/exchange-step";
import { portfolioSearch } from "@/home/home-view";
import { pricesOnDevice } from "@/portfolio/prices.functions";
import {
  UnavailableNotice,
  unavailableNotice,
  whenUnavailable,
} from "@/wallet/unavailable";
import { swapEffects } from "@/wallet/swaps";
import { m } from "@/paraglide/messages";

export const Route = createFileRoute("/_wallet/exchange")({
  ssr: false,
  validateSearch: Schema.toStandardSchemaV1(
    Schema.Struct({ source: Schema.optional(AssetId) }),
  ),
  gcTime: 0,
  preload: false,
  shouldReload: false,
  pendingMs: 0,
  pendingComponent: () => (
    <ExchangeFrame>
      <ExchangeSkeleton />
    </ExchangeFrame>
  ),
  loader: async () => {
    const [outstanding, funds, prices] = await Promise.all([
      Effect.runPromise(swapEffects.outstanding()),
      Effect.runPromise(swapEffects.funds()),
      pricesOnDevice(Option.none()),
    ]);

    return { outstanding, funds, prices };
  },
  component: Exchange,
});

function ExchangeFrame({ children }: { children: React.ReactNode }) {
  return (
    <Screen>
      <TopNav
        title={m.exchange_action()}
        label={m.common_close()}
        icon={<XIcon absoluteStrokeWidth />}
        link={<Link to="/home" search={portfolioSearch} />}
      />
      {children}
    </Screen>
  );
}

function ExchangeSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label={m.exchange_loading()}
      className="flex flex-col gap-2 px-5 pt-2"
    >
      <Skeleton variant="tile" className="h-40 w-full" />
      <Skeleton variant="tile" className="h-40 w-full" />
    </div>
  );
}

const loadNotice = (funds: Exclude<SwapFundsOutcome, SwapFunds>) =>
  Match.valueTags(funds, {
    NotOpened: () => new UnavailableNotice(m.common_account_activating(), true),
    NoWallet: () => new UnavailableNotice(m.session_no_wallet(), false),
    UnsupportedDevice: () =>
      new UnavailableNotice(m.device_cannot_read_key(), false),
    ...whenUnavailable(unavailableNotice),
  });

const startingEntry = (
  balances: ReadonlyArray<SwapBalance>,
  selected: AssetId | undefined,
): Option.Option<ExchangeEntry> => {
  const funded = balances.filter(({ spendable }) => spendable > 0n);

  const source =
    balances.find(({ asset }) => asset.id === selected) ??
    funded.find(({ asset }) => sameAsset(asset, baseAsset)) ??
    funded[0] ??
    balances[0];

  if (source === undefined) return Option.none();

  const destination = balances.find(
    ({ asset }) => !sameAsset(asset, source.asset),
  );

  return destination === undefined
    ? Option.none()
    : Option.some({
        source: source.asset,
        destination: destination.asset,
        side: "source",
        amount: "",
      });
};

const defaultEntry: ExchangeEntry = {
  source: baseAsset,
  destination: nativeAsset,
  side: "source",
  amount: "",
};

function Exchange() {
  const { outstanding, funds, prices } = Route.useLoaderData();
  const { source } = Route.useSearch();
  const funded = Predicate.isTagged(funds, "SwapFunds");

  const starting = funded
    ? startingEntry(funds.balances, source)
    : Option.none<ExchangeEntry>();

  const unresolved = Option.orElse(
    Option.map(outstanding, ({ route }) => route),
    () => (funded ? funds.unresolved : Option.none()),
  );

  const unfunded = (
    <LoadFailure
      title={m.exchange_load_failed()}
      notice={
        funded
          ? new UnavailableNotice(m.exchange_no_pair(), false)
          : loadNotice(funds)
      }
    />
  );

  if (Option.isNone(starting) && Option.isNone(unresolved))
    return <ExchangeFrame>{unfunded}</ExchangeFrame>;

  return (
    <ExchangeFrame>
      <ExchangeFlow
        initial={Option.getOrElse(
          Option.orElse(Option.map(outstanding, entryOfTerms), () => starting),
          () => defaultEntry,
        )}
        unresolved={unresolved}
        balances={
          funded && Option.isSome(starting)
            ? Option.some(funds.balances)
            : Option.none()
        }
        prices={prices}
        unfunded={unfunded}
      />
    </ExchangeFrame>
  );
}
