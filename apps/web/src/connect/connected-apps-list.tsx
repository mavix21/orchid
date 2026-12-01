import { useEffect, useState } from "react";
import { Button } from "@workspace/ui/components/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@workspace/ui/components/item";
import { Skeleton } from "@workspace/ui/components/skeleton";
import { type AccountAddress, loadFromServer } from "@workspace/wallet";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";

import { formattingLocale, formattingTimeZone } from "@/locale/format";
import { m } from "@/paraglide/messages";
import { sessionLapse } from "@/wallet/session-lapse";

import type {
  ConnectedApp,
  ConnectedAppId,
  ConnectedAppsCursor,
} from "./connected-apps-steps";

const loaded = loadFromServer(() => import("./connected-apps-client"));

type AppsView = Data.TaggedEnum<{
  Loading: {};
  Listed: {
    readonly holder: AccountAddress;
    readonly apps: ReadonlyArray<ConnectedApp>;
    readonly next: Option.Option<ConnectedAppsCursor>;
    readonly busy: boolean;
    readonly problem: Option.Option<string>;
  };
  Failed: {};
}>;

type Listed = Extract<AppsView, { _tag: "Listed" }>;

const AppsView = Data.taggedEnum<AppsView>();

const noted = <A, E>(program: Effect.Effect<A, E>) =>
  program.pipe(
    Effect.tapError((failure) =>
      Effect.sync(() => {
        if (Predicate.isTagged(failure, "SessionRequired")) sessionLapse.note();
      }),
    ),
  );

const opening = noted(
  loaded.pipe(Effect.flatMap((client) => client.firstApps)),
).pipe(
  Effect.map(({ holder, page }) =>
    AppsView.Listed({
      holder,
      apps: page.apps,
      next: page.next,
      busy: false,
      problem: Option.none(),
    }),
  ),
  Effect.orElseSucceed(() => AppsView.Failed()),
);

const extending = (listed: Listed) =>
  noted(
    loaded.pipe(
      Effect.flatMap((client) =>
        client.connectedApps(listed.holder, listed.next),
      ),
    ),
  ).pipe(
    Effect.map((page) =>
      AppsView.Listed({
        ...listed,
        apps: [...listed.apps, ...page.apps],
        next: page.next,
      }),
    ),
    Effect.orElseSucceed(() =>
      AppsView.Listed({
        ...listed,
        problem: Option.some(m.connected_apps_more_failed()),
      }),
    ),
  );

const disconnecting = (listed: Listed, app: ConnectedAppId) =>
  noted(
    loaded.pipe(
      Effect.flatMap((client) => client.disconnectApp(listed.holder, app)),
    ),
  ).pipe(
    Effect.map(() =>
      AppsView.Listed({
        ...listed,
        apps: listed.apps.filter(({ id }) => id !== app),
      }),
    ),
    Effect.orElseSucceed(() =>
      AppsView.Listed({
        ...listed,
        problem: Option.some(m.connected_apps_disconnect_failed()),
      }),
    ),
  );

const connectedOn = (seconds: number) =>
  DateTime.toDate(DateTime.makeUnsafe(seconds * 1000)).toLocaleDateString(
    formattingLocale(),
    { dateStyle: "long", timeZone: formattingTimeZone() },
  );

const connection = ({ domain, connectedAt }: ConnectedApp) => {
  const date = connectedOn(connectedAt);

  return Option.match(domain, {
    onNone: () => m.connected_apps_since({ date }),
    onSome: (known) => m.connected_apps_since_domain({ domain: known, date }),
  });
};

export function ConnectedAppsList() {
  const [view, setView] = useState<AppsView>(AppsView.Loading());

  useEffect(() => {
    void Effect.runPromise(opening).then(setView);
  }, []);

  const change = (
    listed: Listed,
    changing: (idle: Listed) => Effect.Effect<AppsView>,
  ) => {
    const idle = AppsView.Listed({
      ...listed,
      busy: false,
      problem: Option.none(),
    });

    setView(AppsView.Listed({ ...idle, busy: true }));
    void Effect.runPromise(changing(idle)).then(setView);
  };

  return Match.valueTags(view, {
    Loading: () => <Skeleton className="h-16 w-full" />,
    Failed: () => (
      <p role="alert" className="text-body text-destructive">
        {m.connected_apps_failed()}
      </p>
    ),
    Listed: (listed) => (
      <div className="flex flex-col gap-2" data-testid="connected-apps">
        {Option.match(listed.problem, {
          onNone: () => null,
          onSome: (text) => (
            <p role="alert" className="text-body text-destructive">
              {text}
            </p>
          ),
        })}
        {listed.apps.length === 0 && Option.isNone(listed.next) ? (
          <p className="text-body text-muted-foreground">
            {m.connected_apps_none()}
          </p>
        ) : null}
        {listed.apps.map((app) => (
          <Item key={app.id} variant="outline">
            <ItemContent>
              <ItemTitle>{app.name}</ItemTitle>
              <ItemDescription wrap>{connection(app)}</ItemDescription>
            </ItemContent>
            <ItemActions>
              <Button
                variant="secondary"
                size="sm"
                disabled={listed.busy}
                onClick={() =>
                  change(listed, (idle) => disconnecting(idle, app.id))
                }
              >
                {m.connected_apps_disconnect()}
              </Button>
            </ItemActions>
          </Item>
        ))}
        {Option.isSome(listed.next) ? (
          <Button
            variant="ghost"
            disabled={listed.busy}
            onClick={() => change(listed, extending)}
          >
            {m.connected_apps_more()}
          </Button>
        ) : null}
      </div>
    ),
  });
}
