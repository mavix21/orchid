import { useMemo } from "react";
import { createIsomorphicFn } from "@tanstack/react-start";
import {
  AccountAddress,
  SavedBackup,
  type SavedOutcome,
  UnclaimedFunds,
} from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { deferred } from "@/components/deferred";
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
  isOverview,
  overviewOnDevice,
  prefetchActivity,
  prefetchOverview,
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
}: HomePrefetch): Option.Option<DeviceHome> =>
  isOverview(overview) && isActivity(activity)
    ? Option.some(
        DeviceHome.make({
          overview: shownOverview(overview),
          arrival: arrivalOf(overview),
          backup: Option.none(),
          activity,
        }),
      )
    : Option.none();

const readOnDevice = async () => {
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
  Effect.flatMap((address) =>
    Effect.all(
      {
        address: Effect.succeed(address),
        overview: prefetchOverview(address),
        activity: prefetchActivity(address),
      },
      { concurrency: "unbounded" },
    ),
  ),
  Effect.option,
);

const readForSession = async () => {
  const prefetched = await Effect.runPromise(prefetchForSession);

  const shown = Option.flatMap(prefetched, shownPrefetch);

  return encodeHomeRead(SessionHome.make({ prefetched, shown }));
};

export const readHome = createIsomorphicFn()
  .server(readForSession)
  .client(readOnDevice);

export function useHomeRead(
  routeId: string,
  loaded: typeof HomeRead.Encoded,
): Option.Option<DeviceHome> {
  const read = useMemo(() => decodeHomeRead(loaded), [loaded]);

  const pending = useMemo(
    () =>
      Predicate.isTagged(read, "SessionHome")
        ? Option.some(read.prefetched)
        : Option.none(),
    [read],
  );

  useDeviceRead(routeId, prefetchedHome, pending);

  return Predicate.isTagged(read, "SessionHome")
    ? read.shown
    : Option.some(read);
}
