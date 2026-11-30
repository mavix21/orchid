import { useMemo } from "react";
import { createIsomorphicFn } from "@tanstack/react-start";
import { AccountAddress, RequestActivityStep } from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  formattingTimeZone,
  viewerNow,
  holdRenderedView,
  releaseRenderedView,
} from "@/locale/format";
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
  timeZone: Schema.String,
  renderedAt: Schema.Number,
  prefetched: Schema.OptionFromNullOr(ActivityPrefetch),
  shown: Schema.OptionFromNullOr(RequestActivityStep),
});

const ActivityRead = Schema.Union([SessionActivity, DeviceActivity]);

const encodeActivityRead = Schema.encodeSync(ActivityRead);
const decodeActivityRead = Schema.decodeSync(ActivityRead);

const prefetchedActivity = sessionPrefetch<ActivityPrefetch>();

const encodeShownActivity = Schema.encodeSync(ShownActivity);

export const activitySnapshot = (activity: typeof ShownActivity.Type) =>
  JSON.stringify(encodeShownActivity(activity));

const readOnDevice = async () => {
  releaseRenderedView();

  return encodeActivityRead(
    DeviceActivity.make({
      activity: await activityOnDevice(prefetchedActivity.take()),
    }),
  );
};

const readForSession = async () => {
  const prefetched = await Effect.runPromise(
    sessionWallet.pipe(
      Effect.flatMap(({ address }) =>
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

  return encodeActivityRead(
    SessionActivity.make({
      timeZone: formattingTimeZone(),
      renderedAt: DateTime.toEpochMillis(viewerNow()),
      prefetched,
      shown,
    }),
  );
};

export const readActivity = createIsomorphicFn()
  .server(readForSession)
  .client(readOnDevice);

export function useActivityRead(
  routeId: string,
  loaded: typeof ActivityRead.Encoded,
): Option.Option<typeof ShownActivity.Type> {
  const read = useMemo(() => {
    const decoded = decodeActivityRead(loaded);

    if (Predicate.isTagged(decoded, "SessionActivity"))
      holdRenderedView(decoded.timeZone, decoded.renderedAt);

    return decoded;
  }, [loaded]);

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
