import type { AccountAddress } from "@workspace/wallet";
import * as Effect from "effect/Effect";

import { deviceKeyStore } from "@/wallet/client";

import type { ConnectedAppId } from "./connected-apps-steps";
import { connectedApps, disconnectApp } from "./connected-apps.functions";

export const holderApps = deviceKeyStore.readPublic().pipe(
  Effect.flatMap(Effect.fromOption),
  Effect.flatMap(({ address }) =>
    connectedApps(address).pipe(
      Effect.map(({ apps }) => ({ holder: address, apps })),
    ),
  ),
);

export const disconnected = (holder: AccountAddress, app: ConnectedAppId) =>
  disconnectApp(holder, app);
