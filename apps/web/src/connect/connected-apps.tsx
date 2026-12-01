import { useCallback, useEffect, useState } from "react";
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

import { calendarDay } from "@/activity/entry";
import { m } from "@/paraglide/messages";
import { sessionLapse, useSessionLapsed } from "@/wallet/session-lapse";

import type { ConnectedApp, ConnectedAppId } from "./connected-apps-steps";

const loaded = loadFromServer(() => import("./connected-apps-client"));

type AppsView = Data.TaggedEnum<{
  Loading: {};
  Listed: {
    readonly holder: AccountAddress;
    readonly apps: ReadonlyArray<ConnectedApp>;
    readonly busy: boolean;
    readonly problem: boolean;
  };
  Failed: {};
}>;

const AppsView = Data.taggedEnum<AppsView>();

const noted = <A, E>(program: Effect.Effect<A, E>) =>
  program.pipe(
    Effect.tapError((failure) =>
      Effect.sync(() => {
        if (Predicate.isTagged(failure, "SessionRequired")) sessionLapse.note();
      }),
    ),
  );

const listing = (problem: boolean) =>
  noted(loaded.pipe(Effect.flatMap((client) => client.holderApps))).pipe(
    Effect.map(({ holder, apps }) =>
      AppsView.Listed({ holder, apps, busy: false, problem }),
    ),
    Effect.catch(() => Effect.succeed(AppsView.Failed())),
  );

const disconnecting = (holder: AccountAddress, app: ConnectedAppId) =>
  noted(
    loaded.pipe(Effect.flatMap((client) => client.disconnected(holder, app))),
  ).pipe(
    Effect.match({ onFailure: () => true, onSuccess: () => false }),
    Effect.flatMap(listing),
  );

const connectedOn = (seconds: number) =>
  calendarDay(DateTime.makeUnsafe(seconds * 1000));

export function ConnectedApps() {
  const [view, setView] = useState<AppsView>(AppsView.Loading());
  const lapsed = useSessionLapsed();

  const reload = useCallback(() => {
    void Effect.runPromise(listing(false)).then(setView);
  }, []);

  useEffect(() => {
    if (!lapsed) reload();
  }, [lapsed, reload]);

  const disconnect = (
    listed: Extract<AppsView, { _tag: "Listed" }>,
    app: ConnectedAppId,
  ) => {
    setView(AppsView.Listed({ ...listed, busy: true, problem: false }));
    void Effect.runPromise(disconnecting(listed.holder, app)).then(setView);
  };

  return (
    <section aria-labelledby="connected-apps" className="flex flex-col gap-2">
      <h2 id="connected-apps" className="px-1 text-label text-muted-foreground">
        {m.connected_apps_title()}
      </h2>
      <p className="px-1 text-body text-pretty text-muted-foreground">
        {m.connected_apps_description()}
      </p>
      {Match.valueTags(view, {
        Loading: () => <Skeleton className="h-16 w-full" />,
        Failed: () => (
          <p role="alert" className="px-1 text-body text-destructive">
            {m.connected_apps_failed()}
          </p>
        ),
        Listed: (listed) => (
          <>
            {listed.problem ? (
              <p role="alert" className="px-1 text-body text-destructive">
                {m.connected_apps_disconnect_failed()}
              </p>
            ) : null}
            {listed.apps.length === 0 ? (
              <p className="px-1 text-body text-muted-foreground">
                {m.connected_apps_none()}
              </p>
            ) : (
              <div className="flex flex-col gap-2" data-testid="connected-apps">
                {listed.apps.map((app) => (
                  <Item key={app.id} variant="outline">
                    <ItemContent>
                      <ItemTitle>{app.name}</ItemTitle>
                      <ItemDescription>
                        {Option.match(app.domain, {
                          onNone: () => "",
                          onSome: (domain) => `${domain} · `,
                        })}
                        {m.connected_apps_since({
                          date: connectedOn(app.connectedAt),
                        })}
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={listed.busy}
                        onClick={() => disconnect(listed, app.id)}
                      >
                        {m.connected_apps_disconnect()}
                      </Button>
                    </ItemActions>
                  </Item>
                ))}
              </div>
            )}
          </>
        ),
      })}
    </section>
  );
}
