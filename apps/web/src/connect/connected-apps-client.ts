import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { deviceKeyStore } from "@/wallet/client";

import { connectedApps, disconnectApp } from "./connected-apps.functions";

export const firstApps = deviceKeyStore.readPublic().pipe(
  Effect.flatMap(Effect.fromOption),
  Effect.flatMap(({ address }) =>
    connectedApps(address, Option.none()).pipe(
      Effect.map((page) => ({ holder: address, page })),
    ),
  ),
);

export { connectedApps, disconnectApp };
