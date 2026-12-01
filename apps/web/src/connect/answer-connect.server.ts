import { PasskeyConsent } from "@workspace/wallet/server";
import * as Layer from "effect/Layer";

import {
  answeringWith,
  requestDatabaseLayer,
  requestPrincipalLayer,
  walletSettingsLayer,
} from "@/server/wallet.server";

import { ConnectedAppOwners } from "./connected-app-owners.server";
import { ConsentRequests } from "./consent-requests.server";

export const answerConnect = answeringWith(
  Layer.mergeAll(
    requestPrincipalLayer,
    ConnectedAppOwners.layer.pipe(Layer.provide(requestDatabaseLayer)),
    ConsentRequests.layer.pipe(Layer.provide(requestDatabaseLayer)),
    PasskeyConsent.layer.pipe(
      Layer.provide(walletSettingsLayer),
      Layer.provide(requestDatabaseLayer),
    ),
  ),
);
