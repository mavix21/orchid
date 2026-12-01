import type {
  GrantSummary,
  OAuthHelpers,
} from "@cloudflare/workers-oauth-provider";
import { createServerFn } from "@tanstack/react-start";
import { AccountAddress } from "@workspace/wallet";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { answerWallet, speakingFor } from "@/server/wallet.server";
import { accepted, reach } from "@/wallet/reach";

import {
  AppDisconnected,
  ConnectedApp,
  ConnectedAppList,
  ConnectedAppId,
} from "./connected-apps-steps";
import { grantOwnerOf } from "./grant-owner.server";
import { requestedOAuth } from "./oauth.server";

const pageSize = 50;

const pagesRead = 10;

const GrantMetadata = Schema.Struct({
  clientName: Schema.String,
  clientDomain: Schema.NullOr(Schema.String),
});

const AppsCall = Schema.Struct({ address: AccountAddress });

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

const grantsFrom = (
  oauth: Pick<OAuthHelpers, "listUserGrants">,
  owner: string,
  cursor: string | undefined,
  pagesLeft: number,
): Effect.Effect<ReadonlyArray<GrantSummary>> =>
  Effect.promise(() =>
    oauth.listUserGrants(owner, { limit: pageSize, cursor }),
  ).pipe(
    Effect.flatMap(({ items, cursor: next }) =>
      next === undefined || pagesLeft <= 1
        ? Effect.succeed(items)
        : grantsFrom(oauth, owner, next, pagesLeft - 1).pipe(
            Effect.map((later) => [...items, ...later]),
          ),
    ),
  );

const listed = (address: AccountAddress) =>
  Effect.gen(function* () {
    const oauth = yield* requestedOAuth;

    const owner = yield* grantOwnerOf(address);

    const grants = yield* grantsFrom(oauth, owner, undefined, pagesRead);

    return new ConnectedAppList({ apps: grants.map(appOf) });
  });

const disconnected = (address: AccountAddress, app: ConnectedAppId) =>
  Effect.gen(function* () {
    const oauth = yield* requestedOAuth;

    const owner = yield* grantOwnerOf(address);

    yield* Effect.promise(() => oauth.revokeGrant(app, owner));

    return new AppDisconnected();
  });

const connectedAppsFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof AppsCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(AppsCall, data, ConnectedAppList, (decoded) =>
      speakingFor(decoded.address, listed(decoded.address)),
    ),
  );

const disconnectAppFn = createServerFn({ method: "POST" })
  .validator(accepted<typeof DisconnectCall.Encoded>())
  .handler(({ data }) =>
    answerWallet(DisconnectCall, data, AppDisconnected, (decoded) =>
      speakingFor(decoded.address, disconnected(decoded.address, decoded.app)),
    ),
  );

export const connectedApps = (address: AccountAddress) =>
  reach(ConnectedAppList, AppsCall, { address }, connectedAppsFn);

export const disconnectApp = (address: AccountAddress, app: ConnectedAppId) =>
  reach(AppDisconnected, DisconnectCall, { address, app }, disconnectAppFn);
