import { useEffect, useEffectEvent, useMemo, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import {
  AccountAddress,
  DollarPrices,
  UnclaimedFunds,
  WalletUnavailable,
  watchAccount,
} from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { deferred } from "@/components/deferred";
import {
  PrefetchedPrices,
  isDollarPrices,
  pricesOnDevice,
} from "@/portfolio/prices.functions";
import { homeReads } from "@/requests/payment-requests.functions";
import {
  formattingTimeZone,
  viewerNow,
  holdRenderedView,
  releaseRenderedView,
} from "@/locale/format";
import {
  devicePorts,
  latestOverviewReadAt,
  pageReadAt,
} from "@/wallet/device-ports";
import { arrivalOf } from "@/wallet/arrival";
import {
  sessionPrefetch,
  sessionWallet,
  useDeviceRead,
} from "@/wallet/session-prefetch";
import {
  PrefetchedActivity,
  PrefetchedOverview,
  ShownActivity,
  ShownOverview,
  activityOnDevice,
  isActivity,
  overviewOnDevice,
} from "@/wallet/session-reads";
import { shownOverview } from "@/wallet/shown-overview";

export const openingFlow = deferred(() =>
  import("@/wallet/opening-flow").then(({ OpeningFlow }) => OpeningFlow),
);

export const OpeningFlow = openingFlow.Component;

const HomePrefetch = Schema.Struct({
  address: AccountAddress,
  overview: PrefetchedOverview,
  activity: PrefetchedActivity,
  prices: PrefetchedPrices,
});

type HomePrefetch = typeof HomePrefetch.Type;

const DeviceHome = Schema.TaggedStruct("DeviceHome", {
  readAt: Schema.DateTimeUtcFromString,
  overview: ShownOverview,
  arrival: Schema.OptionFromNullOr(UnclaimedFunds),
  activity: ShownActivity,
  prices: DollarPrices,
});

export type DeviceHome = typeof DeviceHome.Type;

const SessionHome = Schema.TaggedStruct("SessionHome", {
  timeZone: Schema.String,
  renderedAt: Schema.Number,
  prefetched: Schema.OptionFromNullOr(HomePrefetch),
});

const HomeRead = Schema.Union([SessionHome, DeviceHome]);

const encodeHomeRead = Schema.encodeSync(HomeRead);
const decodeHomeRead = Schema.decodeSync(HomeRead);

const prefetchedHome = sessionPrefetch<HomePrefetch>();

const foregroundHome = sessionPrefetch<{
  readonly shown: DeviceHome;
  readonly movedLedger: number | undefined;
}>();

const isUnavailable = Schema.is(WalletUnavailable);
const staleOnReturnMillis = 15_000;

const shownPrefetch = ({
  overview,
  activity,
  prices,
}: HomePrefetch): Option.Option<DeviceHome> =>
  Predicate.isTagged(overview, "Holding") &&
  isActivity(activity) &&
  isDollarPrices(prices) &&
  Option.isNone(arrivalOf(overview))
    ? Option.some(
        DeviceHome.make({
          readAt: pageReadAt,
          overview,
          arrival: Option.none(),
          activity,
          prices,
        }),
      )
    : Option.none();

const timedOverview = async (prefetched: Option.Option<HomePrefetch>) => {
  const overview = await overviewOnDevice(prefetched);

  return {
    overview,
    readAt: Option.isSome(prefetched) ? pageReadAt : latestOverviewReadAt(),
  };
};

const readOnDevice = async (reloading: boolean) => {
  releaseRenderedView();

  const foreground = reloading ? foregroundHome.take() : Option.none();
  const previous = Option.map(foreground, ({ shown }) => shown);

  const prefetched = Option.isSome(previous)
    ? Option.none()
    : prefetchedHome.take();

  const [{ overview, readAt }, activity, prices] = await Promise.all([
    timedOverview(prefetched),
    activityOnDevice(
      prefetched,
      Option.getOrUndefined(foreground)?.movedLedger,
    ),
    pricesOnDevice(prefetched),
  ]);

  if (Option.isSome(previous) && isUnavailable(overview))
    return encodeHomeRead(DeviceHome.make({ ...previous.value, prices }));

  const shown = shownOverview(overview);

  const sameWallet = Option.filter(
    previous,
    ({ overview: held }) =>
      Predicate.isTagged(held, "Holding") &&
      Predicate.isTagged(shown, "Holding") &&
      held.profile.address === shown.profile.address,
  );

  if (Predicate.isTagged(shown, "NeedsReopening")) await openingFlow.preload();

  return encodeHomeRead(
    DeviceHome.make({
      readAt,
      overview: shown,
      arrival: arrivalOf(overview),
      activity:
        isUnavailable(activity) && Option.isSome(sameWallet)
          ? sameWallet.value.activity
          : activity,
      prices,
    }),
  );
};

const prefetchForSession = sessionWallet.pipe(
  Effect.flatMap(({ address }) =>
    homeReads(address).pipe(
      Effect.catch((failure) =>
        Effect.succeed({
          overview: failure,
          activity: failure,
          prices: failure,
        }),
      ),
      Effect.map((reads) => ({ address, ...reads })),
    ),
  ),
  Effect.option,
);

const readForSession = async (_reloading: boolean) => {
  const prefetched = await Effect.runPromise(prefetchForSession);

  return encodeHomeRead(
    SessionHome.make({
      timeZone: formattingTimeZone(),
      renderedAt: DateTime.toEpochMillis(viewerNow()),
      prefetched,
    }),
  );
};

export const readHome = createIsomorphicFn()
  .server(readForSession)
  .client(readOnDevice);

function useHomeRefresh(routeId: string, read: typeof HomeRead.Type) {
  const router = useRouter();
  const [expiredRead, setExpiredRead] = useState<typeof HomeRead.Type>();

  const watched =
    Predicate.isTagged(read, "DeviceHome") &&
    Predicate.isTagged(read.overview, "Holding")
      ? read.overview.profile.address
      : undefined;

  const refresh = useEffectEvent((movedLedger?: number) => {
    if (!Predicate.isTagged(read, "DeviceHome")) return;

    foregroundHome.hold(Option.some({ shown: read, movedLedger }));
    Effect.runSync(devicePorts.expire);
    void router.invalidate({ filter: (match) => match.routeId === routeId });
  });

  useEffect(() => {
    if (
      !Predicate.isTagged(read, "DeviceHome") ||
      Option.isNone(read.prices.lumen)
    )
      return;

    const expiry = setTimeout(() => {
      setExpiredRead(read);
      refresh();
    }, read.prices.lumen.value.validForMillis);

    return () => clearTimeout(expiry);
  }, [read]);

  const refreshStale = useEffectEvent(() => {
    const shown = router.state.matches.find(
      (match) => match.routeId === routeId,
    );

    if (shown && Date.now() - shown.updatedAt >= staleOnReturnMillis) refresh();
  });

  useEffect(() => {
    if (watched === undefined) return;

    let stop: (() => void) | undefined;

    const follow = () => {
      stop?.();
      stop =
        document.visibilityState === "visible"
          ? watchAccount(watched, (movedLedger) => refresh(movedLedger))
          : undefined;
    };

    const turn = () => {
      follow();

      if (stop) refreshStale();
    };

    follow();
    document.addEventListener("visibilitychange", turn);

    return () => {
      document.removeEventListener("visibilitychange", turn);
      stop?.();
      foregroundHome.take();
    };
  }, [watched]);

  return { lumenPriceExpired: expiredRead === read };
}

const withoutLumenPrice = (home: DeviceHome) =>
  DeviceHome.make({
    ...home,
    prices: new DollarPrices({ ...home.prices, lumen: Option.none() }),
  });

export function useHomeRead(
  routeId: string,
  loaded: typeof HomeRead.Encoded,
): Option.Option<DeviceHome> {
  const read = useMemo(() => {
    const decoded = decodeHomeRead(loaded);

    if (Predicate.isTagged(decoded, "SessionHome"))
      holdRenderedView(decoded.timeZone, decoded.renderedAt);

    return decoded;
  }, [loaded]);

  useDeviceRead(
    routeId,
    prefetchedHome,
    Predicate.isTagged(read, "SessionHome") ? read.prefetched : undefined,
  );

  const { lumenPriceExpired } = useHomeRefresh(routeId, read);

  return Predicate.isTagged(read, "SessionHome")
    ? Option.flatMap(read.prefetched, shownPrefetch)
    : Option.some(lumenPriceExpired ? withoutLumenPrice(read) : read);
}
