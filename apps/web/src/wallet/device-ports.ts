import { type WalletPort, freshReads } from "@workspace/wallet";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

import { swapPort } from "@/exchange/swaps.functions";
import { paymentRequestPort } from "@/requests/payment-requests.functions";

import { port } from "./port.functions";

export const pageReadAt = DateTime.makeUnsafe(performance.timeOrigin);

let overviewReadAt = pageReadAt;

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
  freshReads(
    { wallet: timedPort, requests: paymentRequestPort, swaps: swapPort },
    "20 seconds",
  ),
);
