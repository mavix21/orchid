import { type WalletPort, freshReads } from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { paymentRequestPort } from "@/requests/payment-requests.functions";

import { port } from "./port.functions";

export const ReadTimes = Schema.Struct({
  startedAt: Schema.DateTimeUtcFromString,
  answeredAt: Schema.DateTimeUtcFromString,
});

export type ReadTimes = typeof ReadTimes.Type;

export const pageReadTimes: ReadTimes = {
  startedAt: DateTime.makeUnsafe(performance.timeOrigin),
  answeredAt: DateTime.nowUnsafe(),
};

let overviewReadTimes = pageReadTimes;

export const latestOverviewReadTimes = () => overviewReadTimes;

const timedPort: WalletPort = {
  ...port,
  overview: (address) =>
    Effect.suspend(() => {
      const startedAt = DateTime.nowUnsafe();

      return port.overview(address).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            overviewReadTimes = {
              startedAt,
              answeredAt: DateTime.nowUnsafe(),
            };
          }),
        ),
      );
    }),
};

export const devicePorts = Effect.runSync(
  freshReads({ wallet: timedPort, requests: paymentRequestPort }, "20 seconds"),
);
