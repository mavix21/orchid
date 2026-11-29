import { useMemo } from "react";
import { createIsomorphicFn } from "@tanstack/react-start";
import { AccountAddress } from "@workspace/wallet";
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
  PrefetchedOverview,
  ShownOverview,
  isOverview,
  overviewOnDevice,
  prefetchOverview,
} from "@/wallet/session-reads";
import { shownOverview } from "@/wallet/shown-overview";

const SendPrefetch = Schema.Struct({
  address: AccountAddress,
  overview: PrefetchedOverview,
});

type SendPrefetch = typeof SendPrefetch.Type;

const DeviceSend = Schema.TaggedStruct("DeviceSend", {
  overview: ShownOverview,
});

const SessionSend = Schema.TaggedStruct("SessionSend", {
  prefetched: Schema.OptionFromNullOr(SendPrefetch),
  shown: Schema.OptionFromNullOr(ShownOverview),
});

const SendRead = Schema.Union([SessionSend, DeviceSend]);

const encodeSendRead = Schema.encodeSync(SendRead);
const decodeSendRead = Schema.decodeSync(SendRead);

const prefetchedSend = sessionPrefetch<SendPrefetch>();

const readOnDevice = async () =>
  encodeSendRead(
    DeviceSend.make({
      overview: shownOverview(await overviewOnDevice(prefetchedSend.take())),
    }),
  );

const readForSession = async () => {
  const prefetched = await Effect.runPromise(
    sessionWallet.pipe(
      Effect.flatMap((address) =>
        prefetchOverview(address).pipe(
          Effect.map((overview) => ({ address, overview })),
        ),
      ),
      Effect.option,
    ),
  );

  const shown = Option.flatMap(prefetched, ({ overview }) =>
    isOverview(overview) ? Option.some(shownOverview(overview)) : Option.none(),
  );

  return encodeSendRead(SessionSend.make({ prefetched, shown }));
};

export const readSend = createIsomorphicFn()
  .server(readForSession)
  .client(readOnDevice);

export function useSendRead(
  routeId: string,
  loaded: typeof SendRead.Encoded,
): Option.Option<typeof ShownOverview.Type> {
  const read = useMemo(() => decodeSendRead(loaded), [loaded]);

  const pending = useMemo(
    () =>
      Predicate.isTagged(read, "SessionSend")
        ? Option.some(read.prefetched)
        : Option.none(),
    [read],
  );

  useDeviceRead(routeId, prefetchedSend, pending);

  return Predicate.isTagged(read, "SessionSend")
    ? read.shown
    : Option.some(read.overview);
}
