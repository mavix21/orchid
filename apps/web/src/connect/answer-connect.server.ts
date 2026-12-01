import { env } from "cloudflare:workers";
import { getRequest } from "@tanstack/react-start/server";
import { PasskeyConsent } from "@workspace/wallet/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  answeringWith,
  requestDatabaseLayer,
  requestPrincipalLayer,
  walletSettingsLayer,
} from "@/server/wallet.server";

import { admitsCaller } from "./caller-admission.server";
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

export const admittedPublicly = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.suspend(() =>
    admitsCaller(getRequest(), env.PUBLIC_RATE_LIMITER),
  ).pipe(Effect.andThen(program));
