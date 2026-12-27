import { type WalletPort, freshReads } from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { paymentRequestPort } from "@/requests/payment-requests.functions";

import { port } from "./port.functions";

export const pageOpenedAt = DateTime.makeUnsafe(performance.timeOrigin);

let overviewReadAt = pageOpenedAt;

export const latestOverviewReadAt = () => overviewReadAt;

const timedPort: WalletPort = {
  ...port,
  overview: (address) =>
    Effect.suspend(() => {
      const startedAt = DateTime.nowUnsafe();

      return port.overview(address).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            overviewReadAt = startedAt;
          }),
        ),
      );
    }),
};

export const devicePorts = Effect.runSync(
  freshReads({ wallet: timedPort, requests: paymentRequestPort }, "20 seconds"),
);
