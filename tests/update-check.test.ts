import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { watchForUpdates } from "../src/updateCheck";

const MIN = 60_000;
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function start(answers: (string | null | Error)[]) {
  const look = vi.fn(async () => {
    const a = answers.length > 1 ? answers.shift()! : answers[0];
    if (a instanceof Error) throw a;
    return a === null ? null : { version: a };
  });
  const found = vi.fn();
  const target = new EventTarget();
  const stop = watchForUpdates(look, (u, first) => found(u.version, first), target);
  return { look, found, stop, focus: () => target.dispatchEvent(new Event("focus")) };
}

it("finds a release that ships while the app is open, and tells it once", async () => {
  const w = start([null, "0.7.0"]);
  await vi.advanceTimersByTimeAsync(29 * MIN);
  expect(w.found).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(2 * MIN);
  expect(w.found.mock.calls).toEqual([["0.7.0", false]]);
  await vi.advanceTimersByTimeAsync(120 * MIN);
  expect(w.found).toHaveBeenCalledTimes(1);
  w.stop();
});

it("tells the look at start apart, and a newer release after it", async () => {
  const w = start(["0.7.0", "0.7.1"]);
  await vi.advanceTimersByTimeAsync(31 * MIN);
  expect(w.found.mock.calls).toEqual([["0.7.0", true], ["0.7.1", false]]);
  w.stop();
});

it("keeps looking after a failed look", async () => {
  const w = start([new Error("offline"), "0.7.0"]);
  await vi.advanceTimersByTimeAsync(31 * MIN);
  expect(w.found.mock.calls).toEqual([["0.7.0", false]]);
  w.stop();
});

it("looks when the window comes back, but not each time", async () => {
  const w = start([null]);
  await vi.advanceTimersByTimeAsync(MIN);
  w.focus();
  expect(w.look).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(5 * MIN);
  w.focus();
  w.focus();
  expect(w.look).toHaveBeenCalledTimes(2);
  w.stop();
  await vi.advanceTimersByTimeAsync(60 * MIN);
  w.focus();
  expect(w.look).toHaveBeenCalledTimes(2);
});
