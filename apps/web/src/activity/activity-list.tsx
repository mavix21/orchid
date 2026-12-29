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
  opened,
  onClose,
}: {
  entries: ReadonlyArray<ActivityEntry>;
  paidRequests: ReadonlyArray<PaidRequest>;
  opened?: string;
  onClose?: () => void;
}) {
  const [detail, setDetail] = useState<
    | {
        entry: ActivityEntry;
        open: boolean;
      }
    | undefined
  >();

  const linked = entries.find(({ id }) => id === opened);

  const shown =
    detail ??
    (linked === undefined ? undefined : { entry: linked, open: true });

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
      {shown ? (
        <ActivityDetail
          entry={shown.entry}
          paidRequest={paidRequestOf(paidRequests, shown.entry)}
          open={shown.open}
          onClose={() => {
            setDetail({ ...shown, open: false });
            onClose?.();
          }}
        />
      ) : null}
    </>
  );
}
