import { XIcon } from "lucide-react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Skeleton } from "@workspace/ui/components/skeleton";
import {
  AssetId,
  type SwapBalance,
  type SwapFundsOutcome,
  type SwapFunds,
  baseAsset,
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
import type { ExchangeEntry } from "@/exchange/exchange-step";
import { pricesOnDevice } from "@/portfolio/prices.functions";
import {
  UnavailableNotice,
  unavailableNotice,
  whenUnavailable,
} from "@/wallet/unavailable";
import { swapEffects } from "@/wallet/swaps";
import { m } from "@/paraglide/messages";

const ExchangeSearch = Schema.Struct({
  from: Schema.optional(AssetId),
  swap: Schema.optional(Schema.String.check(Schema.isUUID(4))),
});

export const Route = createFileRoute("/_wallet/exchange")({
  ssr: false,
  validateSearch: Schema.toStandardSchemaV1(ExchangeSearch),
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
    const [funds, prices] = await Promise.all([
      Effect.runPromise(swapEffects.funds()),
      pricesOnDevice(Option.none()),
    ]);

    return { funds, prices };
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
        link={<Link to="/home" />}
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
  from: AssetId | undefined,
): Option.Option<ExchangeEntry> => {
  const funded = balances.filter(({ spendable }) => spendable > 0n);

  const source =
    balances.find(({ asset }) => asset.id === from) ??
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
        amount: "",
      });
};

function Exchange() {
  const { funds, prices } = Route.useLoaderData();
  const { from, swap } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  if (!Predicate.isTagged(funds, "SwapFunds"))
    return (
      <ExchangeFrame>
        <LoadFailure
          title={m.exchange_load_failed()}
          notice={loadNotice(funds)}
        />
      </ExchangeFrame>
    );

  return (
    <ExchangeFrame>
      {Option.match(startingEntry(funds.balances, from), {
        onNone: () => (
          <LoadFailure
            title={m.exchange_load_failed()}
            notice={new UnavailableNotice(m.exchange_no_pair(), false)}
          />
        ),
        onSome: (initial) => (
          <ExchangeFlow
            initial={initial}
            tracked={Option.orElse(funds.unresolved, () =>
              Option.fromUndefinedOr(swap),
            )}
            balances={funds.balances}
            prices={prices}
            onTrack={(route) =>
              void navigate({
                search: { from, swap: Option.getOrUndefined(route) },
                replace: true,
              })
            }
          />
        ),
      })}
    </ExchangeFrame>
  );
}
