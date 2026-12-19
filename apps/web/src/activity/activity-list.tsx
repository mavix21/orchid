import { useState } from "react";
import type { ActivityEntry, PaidRequest } from "@workspace/wallet";

import { ActivityRow } from "@/components/activity-row";
import { deferred } from "@/components/deferred";
import { entryKey, paidRequestOf } from "./entry";

const ActivityDetail = deferred(() =>
  import("./activity-detail").then(({ ActivityDetail }) => ActivityDetail),
).Component;

export function ActivityList({
  entries,
  paidRequests,
}: {
  entries: ReadonlyArray<ActivityEntry>;
  paidRequests: ReadonlyArray<PaidRequest>;
}) {
  const [detail, setDetail] = useState<{
    entry: ActivityEntry;
    open: boolean;
  }>();

  return (
    <>
      <div role="list" className="-mx-2 flex flex-col gap-1">
        {entries.map((entry) => (
          <ActivityRow
            key={entryKey(entry)}
            entry={entry}
            paidRequest={paidRequestOf(paidRequests, entry)}
            onOpen={() => setDetail({ entry, open: true })}
          />
        ))}
      </div>
      {detail ? (
        <ActivityDetail
          entry={detail.entry}
          paidRequest={paidRequestOf(paidRequests, detail.entry)}
          open={detail.open}
          onClose={() => setDetail({ ...detail, open: false })}
        />
      ) : null}
    </>
  );
}
