import * as Schema from "effect/Schema";
import type { AccountWatch } from "../account-watch";
import type { AccountAddress } from "../contract";
import { networkProfile } from "../contract/network-profile";

const settleMillis = 2_000;

const reopenMillis = 1_000;

const retryMillis = 45_000;

const reportedCursors = new Map<AccountAddress, string>();

const decodeOperations = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      _embedded: Schema.Struct({
        records: Schema.Array(Schema.Struct({ paging_token: Schema.String })),
      }),
    }),
  ),
);

const ledgerOf = (cursor: string) => Number(BigInt(cursor) >> 32n);

const latestCursor = async (operations: string) => {
  const response = await fetch(`${operations}?order=desc&limit=1`);
  const { _embedded } = decodeOperations(await response.text());

  return _embedded.records[0]?.paging_token ?? "now";
};

export const watchStellarAccount: AccountWatch = (address, changed) => {
  const operations = `${networkProfile.stellar.horizonUrl}/accounts/${address}/operations`;

  let seen = reportedCursors.get(address);
  let source: EventSource | undefined;
  let reconnecting: ReturnType<typeof setTimeout> | undefined;
  let settling: ReturnType<typeof setTimeout> | undefined;
  let movedLedger: number | undefined;
  let stopped = false;

  const report = () => {
    if (seen !== undefined) reportedCursors.set(address, seen);

    changed(movedLedger);
    movedLedger = undefined;
  };

  const reconnectAfter = (delay: number, before?: () => void) => {
    source?.close();

    if (stopped) return;

    reconnecting = setTimeout(() => {
      before?.();
      connect();
    }, delay);
  };

  const fallBack = () => reconnectAfter(retryMillis, report);

  const open = async () => {
    seen ??= await latestCursor(operations);

    if (stopped) return;

    if (!reportedCursors.has(address)) reportedCursors.set(address, seen);

    source = new EventSource(
      `${operations}?${new URLSearchParams({ cursor: seen })}`,
    );

    source.onmessage = ({ lastEventId }) => {
      seen = lastEventId;
      movedLedger = ledgerOf(lastEventId);
      clearTimeout(settling);
      settling = setTimeout(report, settleMillis);
    };

    source.addEventListener("close", () => reconnectAfter(reopenMillis));
    source.onerror = fallBack;
  };

  function connect() {
    void open().catch(fallBack);
  }

  connect();

  return () => {
    stopped = true;
    source?.close();
    clearTimeout(reconnecting);
    clearTimeout(settling);
  };
};
