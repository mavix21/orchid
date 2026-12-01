import type { GrantSummary } from "@cloudflare/workers-oauth-provider";
import { createServerFn } from "@tanstack/react-start";
import { AccountAddress } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { speakingFor } from "@/server/wallet.server";
import { accepted, reach } from "@/wallet/reach";

import { answerConnect } from "./answer-connect.server";
import { ConnectedAppOwners } from "./connected-app-owners.server";
import {
  AppDisconnected,
  ConnectedApp,
  ConnectedAppId,
  ConnectedAppPage,
  ConnectedAppsCursor,
} from "./connected-apps-steps";
import { requestedOAuth } from "./oauth-api.server";

const pageSize = 50;

const GrantMetadata = Schema.Struct({
  clientName: Schema.String,
  clientDomain: Schema.NullOr(Schema.String),
});

const AppsCall = Schema.Struct({
  address: AccountAddress,
  after: Schema.OptionFromNullOr(ConnectedAppsCursor),
});

const DisconnectCall = Schema.Struct({
  address: AccountAddress,
  app: ConnectedAppId,
});

const appOf = (grant: GrantSummary) => {
  const metadata = Schema.decodeUnknownOption(GrantMetadata)(grant.metadata);

  return new ConnectedApp({
    id: ConnectedAppId.make(grant.id),
    name: Option.match(metadata, {
      onNone: () => grant.clientId,
      onSome: ({ clientName }) => clientName,
    }),
    domain: Option.flatMap(metadata, ({ clientDomain }) =>
      Option.fromNullishOr(clientDomain),
    ),
    connectedAt: grant.createdAt,
  });
};

const listed = (
  address: AccountAddress,
  after: Option.Option<ConnectedAppsCursor>,
) =>
  Effect.gen(function* () {
    const owner = yield* ConnectedAppOwners.use((owners) =>
      owners.find(address),
    );

    if (Option.isNone(owner))
      return new ConnectedAppPage({ apps: [], next: Option.none() });

    const oauth = yield* requestedOAuth;

    const { items, cursor } = yield* Effect.promise(() =>
      oauth.listUserGrants(owner.value, {
        limit: pageSize,
        cursor: Option.getOrUndefined(after),
      }),
    );

    return new ConnectedAppPage({
      apps: items.map(appOf),
      next: Option.map(Option.fromUndefinedOr(cursor), (next) =>
        ConnectedAppsCursor.make(next),
      ),
    });
  });

const disconnected = (address: AccountAddress, app: ConnectedAppId) =>
  Effect.gen(function* () {
    const owner = yield* ConnectedAppOwners.use((owners) =>
      owners.find(address),
    );

    if (Option.isNone(owner)) return new AppDisconnected();

    const oauth = yield* requestedOAuth;

    yield* Effect.promise(() => oauth.revokeGrant(app, owner.value));

    return new AppDisconnected();
  });

const connectedAppsFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AppsCall.Encoded>())
  .handler(({ data }) =>
    answerConnect(AppsCall, data, ConnectedAppPage, (decoded) =>
      speakingFor(decoded.address, listed(decoded.address, decoded.after)),
    ),
  );

const disconnectAppFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof DisconnectCall.Encoded>())
  .handler(({ data }) =>
    answerConnect(DisconnectCall, data, AppDisconnected, (decoded) =>
      speakingFor(decoded.address, disconnected(decoded.address, decoded.app)),
    ),
  );

export const connectedApps = (
  address: AccountAddress,
  after: Option.Option<ConnectedAppsCursor>,
) => reach(ConnectedAppPage, AppsCall, { address, after }, connectedAppsFn);

export const disconnectApp = (address: AccountAddress, app: ConnectedAppId) =>
  reach(AppDisconnected, DisconnectCall, { address, app }, disconnectAppFn);
