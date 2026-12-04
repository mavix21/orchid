import { useEffect, useMemo, useState } from "react";
import { useRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import {
  AccountAddress,
  type Holding,
  SavedBackup,
  type SavedOutcome,
  UnclaimedFunds,
  WalletUnavailable,
} from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { deferred } from "@/components/deferred";
import { homeReads } from "@/requests/payment-requests.functions";
import {
  formattingTimeZone,
  viewerNow,
  holdRenderedView,
  releaseRenderedView,
} from "@/locale/format";
import { devicePorts } from "@/wallet/device-ports";
import { arrivalOf } from "@/wallet/arrival";
import { walletClient } from "@/wallet";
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

const savedBackup = (saved: SavedOutcome): Option.Option<SavedBackup> =>
  Match.valueTags(saved, {
    SavedWallet: ({ backup }) => Option.some(backup),
    NoWallet: () => Option.some<SavedBackup>("none"),
    UnsupportedDevice: () => Option.some<SavedBackup>("none"),
    Offline: () => Option.none(),
    ServerUnreachable: () => Option.none(),
    LedgerUnreachable: () => Option.none(),
    ServiceFailed: () => Option.none(),
    SessionRequired: () => Option.none(),
    RateLimited: () => Option.none(),
    InvalidResponse: () => Option.none(),
  });

export const openingFlow = deferred(() =>
  import("@/wallet/opening-flow").then(({ OpeningFlow }) => OpeningFlow),
);

export const OpeningFlow = openingFlow.Component;

const HomePrefetch = Schema.Struct({
  address: AccountAddress,
  backup: SavedBackup,
  overview: PrefetchedOverview,
  activity: PrefetchedActivity,
});

type HomePrefetch = typeof HomePrefetch.Type;

const DeviceHome = Schema.TaggedStruct("DeviceHome", {
  overview: ShownOverview,
  arrival: Schema.OptionFromNullOr(UnclaimedFunds),
  backup: Schema.OptionFromNullOr(SavedBackup),
  activity: ShownActivity,
});

export type DeviceHome = typeof DeviceHome.Type;

const SessionHome = Schema.TaggedStruct("SessionHome", {
  timeZone: Schema.String,
  renderedAt: Schema.Number,
  prefetched: Schema.OptionFromNullOr(HomePrefetch),
  shown: Schema.OptionFromNullOr(DeviceHome),
});

const HomeRead = Schema.Union([SessionHome, DeviceHome]);

const encodeHomeRead = Schema.encodeSync(HomeRead);
const decodeHomeRead = Schema.decodeSync(HomeRead);

const prefetchedHome = sessionPrefetch<HomePrefetch>();

const shownPrefetch = ({
  overview,
  activity,
  backup,
}: HomePrefetch): Option.Option<DeviceHome> =>
  Predicate.isTagged(overview, "Holding") &&
  isActivity(activity) &&
  Option.isNone(arrivalOf(overview))
    ? Option.some(
        DeviceHome.make({
          overview,
          arrival: Option.none(),
          backup: Option.some(backup),
          activity,
        }),
      )
    : Option.none();

const readOnDevice = async () => {
  releaseRenderedView();

  const prefetched = prefetchedHome.take();

  const [overview, saved, activity] = await Promise.all([
    overviewOnDevice(prefetched),
    walletClient.saved(),
    activityOnDevice(prefetched),
  ]);

  const shown = shownOverview(overview);

  if (Predicate.isTagged(shown, "NeedsReopening")) await openingFlow.preload();

  return encodeHomeRead(
    DeviceHome.make({
      overview: shown,
      arrival: arrivalOf(overview),
      backup: savedBackup(saved),
      activity,
    }),
  );
};

const prefetchForSession = sessionWallet.pipe(
  Effect.flatMap(({ address, backup }) =>
    homeReads(address).pipe(
      Effect.catch((failure) =>
        Effect.succeed({ overview: failure, activity: failure }),
      ),
      Effect.map((reads) => ({ address, backup, ...reads })),
    ),
  ),
  Effect.option,
);

const readForSession = async () => {
  const prefetched = await Effect.runPromise(prefetchForSession);

  return encodeHomeRead(
    SessionHome.make({
      timeZone: formattingTimeZone(),
      renderedAt: DateTime.toEpochMillis(viewerNow()),
      prefetched,
      shown: Option.flatMap(prefetched, shownPrefetch),
    }),
  );
};

export const readHome = createIsomorphicFn()
  .server(readForSession)
  .client(readOnDevice);

const balancePollInterval = 45_000;

const isUnavailable = Schema.is(WalletUnavailable);

function useHomeRefresh(routeId: string, read: typeof HomeRead.Type) {
  const router = useRouter();

  const [refreshed, setRefreshed] = useState<{
    source: DeviceHome;
    overview: Holding;
  }>();

  useEffect(() => {
    if (
      !Predicate.isTagged(read, "DeviceHome") ||
      !Predicate.isTagged(read.overview, "Holding")
    )
      return;

    const address = read.overview.profile.address;
    let latest = read.overview;
    let active = true;
    let refreshing = false;
    let poll: number | undefined;
    let resume: number | undefined;

    const visible = () => document.visibilityState === "visible";

    const refresh = async (returning: boolean) => {
      if (!visible() || refreshing) return;

      refreshing = true;

      try {
        if (returning) Effect.runSync(devicePorts.expireOverview);

        const overview = await walletClient.overview();

        if (!active || !visible() || isUnavailable(overview)) return;

        if (
          !Predicate.isTagged(overview, "Holding") ||
          overview.profile.address !== address
        ) {
          await router.invalidate({
            filter: (match) => match.routeId === routeId,
          });

          return;
        }

        if (Equal.equals(latest, overview)) return;

        latest = overview;
        setRefreshed({ source: read, overview });
      } finally {
        refreshing = false;
      }
    };

    const syncPolling = () => {
      window.clearInterval(poll);

      if (visible()) {
        poll = window.setInterval(
          () => void refresh(false),
          balancePollInterval,
        );
      }
    };

    const resumeHome = () => {
      window.clearTimeout(resume);
      syncPolling();

      if (visible()) {
        resume = window.setTimeout(() => void refresh(true), 0);
      }
    };

    const restoreHome = (event: PageTransitionEvent) => {
      if (event.persisted) resumeHome();
    };

    syncPolling();
    document.addEventListener("visibilitychange", resumeHome);
    window.addEventListener("pageshow", restoreHome);

    return () => {
      active = false;
      window.clearInterval(poll);
      window.clearTimeout(resume);
      document.removeEventListener("visibilitychange", resumeHome);
      window.removeEventListener("pageshow", restoreHome);
    };
  }, [read, router, routeId]);

  if (Predicate.isTagged(read, "SessionHome")) return read.shown;

  if (refreshed?.source !== read) return Option.some(read);

  return Option.some(
    DeviceHome.make({
      ...read,
      overview: refreshed.overview,
      arrival: arrivalOf(refreshed.overview),
    }),
  );
}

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

  const pending = useMemo(
    () =>
      Predicate.isTagged(read, "SessionHome")
        ? Option.some(read.prefetched)
        : Option.none(),
    [read],
  );

  useDeviceRead(routeId, prefetchedHome, pending);

  return useHomeRefresh(routeId, read);
}
