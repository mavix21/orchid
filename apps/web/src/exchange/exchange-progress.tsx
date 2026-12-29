import { Link } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import type { Asset, SwapTerms } from "@workspace/wallet";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { ViewActivity } from "@/components/next-steps";
import {
  BloomActions,
  BloomHero,
  OrchidBloom,
} from "@/components/orchid-bloom";
import { ScreenActions, ScreenNote, ScreenStatus } from "@/components/screen";
import { TokenIcon } from "@/components/token-icon";
import { m } from "@/paraglide/messages";

import { exactMoneyLabel } from "./exchange-money";
import type { ConcludedState, ExchangeEntry } from "./exchange-step";

function TradingPlaces({
  source,
  destination,
  moving,
}: {
  source: Asset;
  destination: Asset;
  moving: boolean;
}) {
  const coins = [
    { asset: source, place: "left-0" },
    { asset: destination, place: "right-0" },
  ];

  return (
    <div aria-hidden="true" className="relative size-56">
      <div className="orchid-glow orchid-glow-pulse absolute -inset-1/8 rounded-full" />
      <OrchidBloom
        motion={moving ? "sway" : "rest"}
        className="absolute inset-10 size-36"
      />
      <div
        data-moving={moving ? "" : undefined}
        className="exchange-orbit absolute inset-0"
      >
        {coins.map(({ asset, place }) => (
          <span
            key={asset.id}
            className={`absolute top-1/2 -translate-y-1/2 ${place}`}
          >
            <span className="exchange-coin flex rounded-full ring-4 ring-cutout">
              <TokenIcon asset={asset} size="lg" />
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

const homeLink = <Link to="/home" data-testid="result-home" />;

export function ExchangeFollowing({ entry }: { entry: ExchangeEntry }) {
  return (
    <ScreenStatus
      title={m.exchange_following_title()}
      data-testid="exchange-following"
      media={
        <TradingPlaces
          source={entry.source}
          destination={entry.destination}
          moving
        />
      }
    >
      <ScreenNote>{m.exchange_following_note()}</ScreenNote>
    </ScreenStatus>
  );
}

export function ExchangeStalled({
  entry,
  message,
  onCheck,
}: {
  entry: ExchangeEntry;
  message: string;
  onCheck: () => void;
}) {
  return (
    <>
      <ScreenStatus
        title={m.exchange_stalled_title()}
        data-testid="exchange-stalled"
        media={
          <TradingPlaces
            source={entry.source}
            destination={entry.destination}
            moving={false}
          />
        }
      >
        <ScreenNote>{message}</ScreenNote>
      </ScreenStatus>
      <ScreenActions>
        <Button
          className="w-full"
          onClick={onCheck}
          data-testid="check-exchange"
        >
          {m.send_see_status()}
        </Button>
        <Button
          className="w-full"
          variant="secondary"
          nativeButton={false}
          render={homeLink}
        >
          {m.common_back_home()}
        </Button>
      </ScreenActions>
    </>
  );
}

const failureCopy = (
  state: Exclude<ConcludedState, { readonly _tag: "SwapSettled" }>,
) =>
  Match.valueTags(state, {
    SwapExpired: () => ({
      title: m.exchange_failed_title(),
      note: m.exchange_expired_note(),
    }),
    SwapFailed: ({ reason }) =>
      Match.value(reason).pipe(
        Match.when("belowMinimum", () => ({
          title: m.exchange_moved_title(),
          note: m.exchange_moved_note(),
        })),
        Match.when("aboveMaximum", () => ({
          title: m.exchange_moved_title(),
          note: m.exchange_above_maximum(),
        })),
        Match.when("expired", () => ({
          title: m.exchange_failed_title(),
          note: m.exchange_expired_note(),
        })),
        Match.when("rejected", () => ({
          title: m.exchange_failed_title(),
          note: m.exchange_failed_note(),
        })),
        Match.exhaustive,
      ),
  });

function ExchangeFailed({
  entry,
  state,
  onRetry,
}: {
  entry: ExchangeEntry;
  state: Exclude<ConcludedState, { readonly _tag: "SwapSettled" }>;
  onRetry: () => void;
}) {
  const { title, note } = failureCopy(state);

  return (
    <>
      <ScreenStatus
        title={title}
        data-testid="exchange-outcome"
        data-outcome={state._tag}
        media={
          <TradingPlaces
            source={entry.source}
            destination={entry.destination}
            moving={false}
          />
        }
      >
        <ScreenNote>{note}</ScreenNote>
      </ScreenStatus>
      <ScreenActions>
        <Button
          className="w-full"
          onClick={onRetry}
          data-testid="retry-exchange"
        >
          {m.exchange_see_new_price()}
        </Button>
        <Button
          className="w-full"
          variant="secondary"
          nativeButton={false}
          render={homeLink}
        >
          {m.common_back_home()}
        </Button>
      </ScreenActions>
    </>
  );
}

export function ExchangeConcluded({
  entry,
  terms,
  state,
  onRetry,
}: {
  entry: ExchangeEntry;
  terms: Option.Option<SwapTerms>;
  state: ConcludedState;
  onRetry: () => void;
}) {
  if (!Predicate.isTagged(state, "SwapSettled"))
    return <ExchangeFailed entry={entry} state={state} onRetry={onRetry} />;

  return (
    <>
      <main
        role="status"
        className="flex flex-1 flex-col px-5"
        data-testid="exchange-outcome"
        data-outcome={state._tag}
      >
        <BloomHero
          motion="flourish"
          label={m.exchange_received()}
          amount={exactMoneyLabel(state.received, entry.destination)}
        >
          {Option.match(terms, {
            onNone: () => null,
            onSome: ({ source }) => (
              <ScreenNote>
                {m.exchange_gave({
                  amount: exactMoneyLabel(state.spent, source),
                })}
              </ScreenNote>
            ),
          })}
        </BloomHero>
      </main>
      <BloomActions>
        <Button className="w-full" nativeButton={false} render={homeLink}>
          {m.common_done()}
        </Button>
        <ViewActivity
          entry={Option.getOrUndefined(Option.map(terms, ({ route }) => route))}
        />
      </BloomActions>
    </>
  );
}
