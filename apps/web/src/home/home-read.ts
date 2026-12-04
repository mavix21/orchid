import { useEffect, useMemo } from "react";
import { useRouter } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import {
  AccountAddress,
  SavedBackup,
  type SavedOutcome,
  UnclaimedFunds,
  WalletUnavailable,
} from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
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
const foregroundHome = sessionPrefetch<DeviceHome>();
const isUnavailable = Schema.is(WalletUnavailable);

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

const readOnDevice = async (reloading: boolean) => {
  releaseRenderedView();

  const previous = reloading ? foregroundHome.take() : Option.none();

  const prefetched = Option.isSome(previous)
    ? Option.none()
    : prefetchedHome.take();

  const [overview, saved, activity] = await Promise.all([
    overviewOnDevice(prefetched),
    walletClient.saved(),
    activityOnDevice(prefetched),
  ]);

  if (Option.isSome(previous) && isUnavailable(overview))
    return encodeHomeRead(previous.value);

  const shown = shownOverview(overview);

  const sameWallet = Option.filter(
    previous,
    ({ overview: held }) =>
      Predicate.isTagged(held, "Holding") &&
      Predicate.isTagged(shown, "Holding") &&
      held.profile.address === shown.profile.address,
  );

  const backup = Option.orElse(savedBackup(saved), () =>
    Option.flatMap(sameWallet, (home) => home.backup),
  );

  if (Predicate.isTagged(shown, "NeedsReopening")) await openingFlow.preload();

  return encodeHomeRead(
    DeviceHome.make({
      overview: shown,
      arrival: arrivalOf(overview),
      backup,
      activity:
        isUnavailable(activity) && Option.isSome(sameWallet)
          ? sameWallet.value.activity
          : activity,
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

const readForSession = async (_reloading: boolean) => {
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

function useHomeRefresh(routeId: string, read: typeof HomeRead.Type) {
  const router = useRouter();

  useEffect(() => {
    if (
      !Predicate.isTagged(read, "DeviceHome") ||
      !Predicate.isTagged(read.overview, "Holding")
    )
      return;

    const refresh = () => {
      if (document.visibilityState !== "visible") return;

      foregroundHome.hold(Option.some(read));

      Effect.runSync(devicePorts.expireOverview);
      void router.invalidate({ filter: (match) => match.routeId === routeId });
    };

    document.addEventListener("visibilitychange", refresh);

    return () => {
      document.removeEventListener("visibilitychange", refresh);
      foregroundHome.take();
    };
  }, [read, router, routeId]);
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

  useHomeRefresh(routeId, read);

  return Predicate.isTagged(read, "SessionHome")
    ? read.shown
    : Option.some(read);
}
