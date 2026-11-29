import { useMemo } from "react";
import { createIsomorphicFn } from "@tanstack/react-start";
import { AccountAddress, RequestActivityStep } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  sessionPrefetch,
  sessionWallet,
  useDeviceRead,
} from "@/wallet/session-prefetch";
import {
  PrefetchedActivity,
  ShownActivity,
  activityOnDevice,
  isActivity,
  prefetchActivity,
} from "@/wallet/session-reads";

const ActivityPrefetch = Schema.Struct({
  address: AccountAddress,
  activity: PrefetchedActivity,
});

type ActivityPrefetch = typeof ActivityPrefetch.Type;

const DeviceActivity = Schema.TaggedStruct("DeviceActivity", {
  activity: ShownActivity,
});

const SessionActivity = Schema.TaggedStruct("SessionActivity", {
  prefetched: Schema.OptionFromNullOr(ActivityPrefetch),
  shown: Schema.OptionFromNullOr(RequestActivityStep),
});

const ActivityRead = Schema.Union([SessionActivity, DeviceActivity]);

const encodeActivityRead = Schema.encodeSync(ActivityRead);
const decodeActivityRead = Schema.decodeSync(ActivityRead);

const prefetchedActivity = sessionPrefetch<ActivityPrefetch>();

const readOnDevice = async () =>
  encodeActivityRead(
    DeviceActivity.make({
      activity: await activityOnDevice(prefetchedActivity.take()),
    }),
  );

const readForSession = async () => {
  const prefetched = await Effect.runPromise(
    sessionWallet.pipe(
      Effect.flatMap((address) =>
        prefetchActivity(address).pipe(
          Effect.map((activity) => ({ address, activity })),
        ),
      ),
      Effect.option,
    ),
  );

  const shown = Option.filter(
    Option.map(prefetched, ({ activity }) => activity),
    isActivity,
  );

  return encodeActivityRead(SessionActivity.make({ prefetched, shown }));
};

export const readActivity = createIsomorphicFn()
  .server(readForSession)
  .client(readOnDevice);

export function useActivityRead(
  routeId: string,
  loaded: typeof ActivityRead.Encoded,
): Option.Option<typeof ShownActivity.Type> {
  const read = useMemo(() => decodeActivityRead(loaded), [loaded]);

  const pending = useMemo(
    () =>
      Predicate.isTagged(read, "SessionActivity")
        ? Option.some(read.prefetched)
        : Option.none(),
    [read],
  );

  useDeviceRead(routeId, prefetchedActivity, pending);

  return Predicate.isTagged(read, "SessionActivity")
    ? read.shown
    : Option.some(read.activity);
}
