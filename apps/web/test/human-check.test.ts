import * as Option from "effect/Option";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  interactHumanCheck,
  mountHumanCheck,
  offerHumanCheck,
  takeHumanCheck,
} from "../src/wallet/human-check";

let unmount = () => {};

beforeEach(() => {
  vi.useFakeTimers();
  unmount = mountHumanCheck();
});

afterEach(() => {
  unmount();
  vi.useRealTimers();
});

it("waits for a person who is still solving the check", async () => {
  const taken = takeHumanCheck();

  interactHumanCheck();
  await vi.advanceTimersByTimeAsync(60_000);
  offerHumanCheck("solved");

  expect(await taken).toEqual(Option.some("solved"));
});

it("goes on without a token when the check never responds", async () => {
  const taken = takeHumanCheck();

  await vi.advanceTimersByTimeAsync(10_000);

  expect(await taken).toEqual(Option.none());
});
