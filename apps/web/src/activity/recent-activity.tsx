import { useState } from "react";
import { Link, useRouter } from "@tanstack/react-router";
import { Button } from "@workspace/ui/components/button";
import {
  type ActivityEntry,
  type Asset,
  type ActivityOutcome,
  type RequestActivityPage,
  sameAsset,
} from "@workspace/wallet";
import * as Predicate from "effect/Predicate";

import { ActivityList } from "./activity-list";

import { m } from "@/paraglide/messages";

const recentCount = 5;

export function RecentActivity({
  activity,
  asset,
}: {
  activity: ActivityOutcome;
  asset?: Asset;
}) {
  return (
    <section
      aria-labelledby="activity-title"
      data-testid="recent-activity"
      data-entries={
        Predicate.isTagged(activity, "RequestActivityPage")
          ? activity.page.entries.length
          : undefined
      }
      className="flex flex-col gap-2"
    >
      <div className="flex items-center justify-between">
        <h2 id="activity-title" className="text-label-lg">
          {m.nav_activity()}
        </h2>
        <Link
          to="/activity"
          className="rounded-xs text-label text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {m.activity_view_all()}
        </Link>
      </div>
      {Predicate.isTagged(activity, "RequestActivityPage") ? (
        <RecentEntries activity={activity} asset={asset} />
      ) : (
        <ActivityProblem />
      )}
    </section>
  );
}

const involves = (entry: ActivityEntry, asset: Asset) => {
  if (Predicate.isTagged(entry, "SwapActivity"))
    return (
      sameAsset(entry.source, asset) || sameAsset(entry.destination, asset)
    );

  return sameAsset(
    Predicate.isTagged(entry, "SentActivity")
      ? entry.receipt.asset
      : entry.asset,
    asset,
  );
};

function RecentEntries({
  activity: { page, paidRequests },
  asset,
}: {
  activity: RequestActivityPage;
  asset: Asset | undefined;
}) {
  const entries = asset
    ? page.entries.filter((entry) => involves(entry, asset))
    : page.entries;

  if (asset && entries.length === 0)
    return (
      <p className="py-3 text-body text-muted-foreground">
        {m.asset_no_recent({ asset: asset.code })}
      </p>
    );

  return entries.length === 0 ? (
    <NoEntries />
  ) : (
    <ActivityList
      entries={entries.slice(0, recentCount)}
      paidRequests={paidRequests}
    />
  );
}

export function NoEntries() {
  return (
    <p className="py-3 text-body text-muted-foreground">{m.activity_empty()}</p>
  );
}

function ActivityProblem() {
  const router = useRouter();
  const [retrying, setRetrying] = useState(false);

  const retry = () => {
    setRetrying(true);
    void router.invalidate().finally(() => setRetrying(false));
  };

  return (
    <div className="flex flex-col items-start gap-3 py-3">
      <p className="text-body text-muted-foreground">
        {m.activity_load_failed()}
      </p>
      <Button size="sm" variant="secondary" disabled={retrying} onClick={retry}>
        {m.common_retry()}
      </Button>
    </div>
  );
}
