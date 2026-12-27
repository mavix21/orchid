import { useState } from "react";
import type { PaidRequest } from "@workspace/wallet";

import { ActivityRow } from "@/components/activity-row";
import { deferred } from "@/components/deferred";
import { type ListedEntry, entryKey, paidRequestOf } from "./entry";

const ActivityDetail = deferred(() =>
  import("./activity-detail").then(({ ActivityDetail }) => ActivityDetail),
).Component;

export function ActivityList({
  entries,
  paidRequests,
}: {
  entries: ReadonlyArray<ListedEntry>;
  paidRequests: ReadonlyArray<PaidRequest>;
}) {
  const [detail, setDetail] = useState<{
    entry: ListedEntry;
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
