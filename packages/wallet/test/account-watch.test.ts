import { afterEach, beforeEach, expect, it, vi } from "@effect/vitest";
import { watchAccount } from "../src/account-watch";
import { AccountAddress } from "../src/contract";
import { jsonResponse } from "./http-answering";

class HorizonStream extends EventTarget {
  static opened: Array<HorizonStream> = [];
  onmessage: ((event: MessageEvent) => void) | undefined;
  onerror: (() => void) | undefined;

  constructor(readonly url: string) {
    super();
    HorizonStream.opened.push(this);
  }

  close() {}
}

const latestStream = async () => {
  await vi.advanceTimersByTimeAsync(0);

  const stream = HorizonStream.opened.at(-1);

  if (!stream) throw new Error("No stream was opened");

  return {
    cursor: new URL(stream.url).searchParams.get("cursor"),
    deliver: (cursor: string) =>
      stream.onmessage?.(new MessageEvent("message", { lastEventId: cursor })),
    fail: () => stream.onerror?.(),
  };
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("EventSource", HorizonStream);
  vi.stubGlobal("fetch", async () =>
    jsonResponse('{"_embedded":{"records":[{"paging_token":"100"}]}}'),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("replays an operation that arrived just before the watch stopped", async () => {
  const address = AccountAddress.make(
    "GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6",
  );

  const movedLedgers: Array<number | undefined> = [];

  const reread = (movedLedger?: number) => {
    movedLedgers.push(movedLedger);
  };

  const stop = watchAccount(address, reread);
  const first = await latestStream();

  first.deliver("26056729066221569");
  first.deliver("");
  await vi.advanceTimersByTimeAsync(2_000);
  first.deliver("26056737656152065");
  stop();
  await vi.advanceTimersByTimeAsync(2_000);

  const stopAgain = watchAccount(address, reread);

  expect((await latestStream()).cursor).toBe("26056729066221569");
  expect(movedLedgers).toEqual([6_066_805]);
  stopAgain();
});

it("rereads gently while the stream fails, until stopped", async () => {
  const address = AccountAddress.make(
    "GEDQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQOBYHA4DQPOLF",
  );

  let rereads = 0;
  const stop = watchAccount(address, () => rereads++);

  (await latestStream()).fail();
  await vi.advanceTimersByTimeAsync(45_000);
  expect(rereads).toBe(1);

  (await latestStream()).fail();
  stop();
  await vi.advanceTimersByTimeAsync(45_000);
  expect(rereads).toBe(1);
});
