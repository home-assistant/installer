import { expect } from "@open-wc/testing";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import {
  DownloadStallWatch,
  RECOVERED_FACTOR,
  STALLED_BYTES_PER_SECOND,
  STALL_WINDOW_MS,
} from "../../../src/utils/download-stall.js";

const SECOND = 1000;
/** Bytes at exactly the stalled speed over a whole window */
const WINDOW_AT_STALL = (STALLED_BYTES_PER_SECOND * STALL_WINDOW_MS) / SECOND;
const TOTAL = 1_000_000_000;

describe("DownloadStallWatch", () => {
  const realNow = Date.now;
  const realSetInterval = window.setInterval;
  const realClearInterval = window.clearInterval;
  let now = 0;
  let reading = { downloading: true, bytes: 0, totalBytes: TOTAL };
  let updates = 0;
  let watch: DownloadStallWatch;
  /** The intervals set, by id, which only run when `tick` says */
  let intervals: Map<number, { run: () => void; every: number; due: number }>;
  let lastInterval = 0;

  /** Time passes, the host updates with `bytes`, and the watch looks */
  function at(ms: number, bytes = reading.bytes) {
    now = ms;
    reading = { ...reading, bytes };
    watch.hostUpdate();
    return watch.stalled;
  }

  /** Time passes with no host update, and any interval due runs */
  function tick(to: number) {
    for (;;) {
      const next = [...intervals.values()]
        .filter((interval) => interval.due <= to)
        .sort((a, b) => a.due - b.due)[0];
      if (!next) break;
      now = next.due;
      next.due += next.every;
      next.run();
    }
    now = to;
  }

  beforeEach(() => {
    now = 1_000_000;
    reading = { downloading: true, bytes: 0, totalBytes: TOTAL };
    updates = 0;
    intervals = new Map();
    Date.now = () => now;
    window.setInterval = ((run: () => void, every: number) => {
      lastInterval++;
      intervals.set(lastInterval, { run, every, due: now + every });
      return lastInterval;
    }) as unknown as typeof window.setInterval;
    window.clearInterval = ((id?: number) => {
      if (id !== undefined) intervals.delete(id);
    }) as typeof window.clearInterval;
    const host: ReactiveControllerHost = {
      addController: (_: ReactiveController) => {},
      removeController: () => {},
      requestUpdate: () => {
        updates++;
      },
      updateComplete: Promise.resolve(true),
    };
    watch = new DownloadStallWatch(host, () => reading);
    watch.hostConnected();
  });

  afterEach(() => {
    watch.hostDisconnected();
    Date.now = realNow;
    window.setInterval = realSetInterval;
    window.clearInterval = realClearInterval;
  });

  it("calls a download stuck once it got next to nothing for a whole window", () => {
    const start = now;
    expect(at(start, 1000)).to.be.false;
    expect(at(start + 30 * SECOND, 2000)).to.be.false;
    expect(at(start + STALL_WINDOW_MS - SECOND, 3000)).to.be.false;
    expect(at(start + STALL_WINDOW_MS, 4000)).to.be.true;
    // The host is updating already, so it renders the change without another
    expect(updates).to.equal(0);
  });

  it("calls it stuck with no progress at all, as a stuck download reports none", () => {
    const start = now;
    at(start, 5_000_000);
    expect(at(start + STALL_WINDOW_MS)).to.be.true;
  });

  it("looks on its own when the host doesn't update, until it disconnects", () => {
    const start = now;
    at(start, 5_000_000);

    // A whole minute with no progress, so no host update
    tick(start + STALL_WINDOW_MS - SECOND);
    expect(watch.stalled).to.be.false;
    expect(updates).to.equal(0);
    tick(start + STALL_WINDOW_MS);
    expect(watch.stalled).to.be.true;
    expect(updates).to.equal(1);

    // Disconnected, it stops looking: nothing would say it stalled again
    watch.hostDisconnected();
    expect(watch.stalled).to.be.false;
    expect(intervals.size).to.equal(0);
    tick(start + 3 * STALL_WINDOW_MS);
    expect(watch.stalled).to.be.false;
    expect(updates).to.equal(1);
  });

  it("doesn't watch before the first bytes come, as the download may not have started", () => {
    // Linux reports the download at 0 bytes while it asks for a password
    const start = now;
    expect(at(start, 0)).to.be.false;
    tick(start + 3 * STALL_WINDOW_MS);
    expect(watch.stalled).to.be.false;
    expect(at(start + 4 * STALL_WINDOW_MS)).to.be.false;
    expect(updates).to.equal(0);
  });

  it("doesn't watch a download that has all its bytes", () => {
    const start = now;
    at(start, TOTAL);
    expect(at(start + STALL_WINDOW_MS)).to.be.false;
  });

  it("leaves a slow download alone that still gets somewhere", () => {
    const start = now;
    at(start, 1);
    for (let s = 5; s <= 180; s += 5) {
      const bytes = 1 + 2 * STALLED_BYTES_PER_SECOND * s;
      expect(at(start + s * SECOND, bytes), `${s}s`).to.be.false;
    }
  });

  it("judges by the last window, not the whole download", () => {
    const start = now;
    at(start, 1);
    // Fast at first, then stuck
    at(start + 10 * SECOND, 500_000_000);
    expect(at(start + 10 * SECOND + STALL_WINDOW_MS - SECOND)).to.be.false;
    expect(at(start + 10 * SECOND + STALL_WINDOW_MS)).to.be.true;

    // Going again clears it, once the window holds enough
    const resumed = start + 10 * SECOND + STALL_WINDOW_MS;
    expect(
      at(resumed + SECOND, 500_000_000 + RECOVERED_FACTOR * WINDOW_AT_STALL)
    ).to.be.false;
  });

  it("only clears once clearly faster, so a speed near the limit doesn't flip it", () => {
    const start = now;
    at(start, 1);
    expect(at(start + STALL_WINDOW_MS, WINDOW_AT_STALL)).to.be.true;

    // Somewhat over the stalled speed keeps it on
    let bytes = WINDOW_AT_STALL;
    for (let s = 5; s <= 180; s += 5) {
      bytes += (s % 10 === 0 ? 1.2 : 1) * STALLED_BYTES_PER_SECOND * 5;
      expect(at(start + STALL_WINDOW_MS + s * SECOND, bytes), `${s}s`).to.be
        .true;
    }

    // Twice the stalled speed over the window clears it
    const fast = start + STALL_WINDOW_MS + 180 * SECOND;
    bytes += RECOVERED_FACTOR * WINDOW_AT_STALL;
    expect(at(fast + SECOND, bytes)).to.be.false;
  });

  it("starts over for a new download, and stops looking when none runs", () => {
    const start = now;
    at(start, 1_000_000);
    expect(at(start + STALL_WINDOW_MS)).to.be.true;

    // Try again downloads from the start, which must get a whole window first
    expect(at(start + STALL_WINDOW_MS + SECOND, 1000)).to.be.false;
    expect(at(start + 2 * STALL_WINDOW_MS)).to.be.false;
    expect(at(start + 2 * STALL_WINDOW_MS + SECOND)).to.be.true;

    reading = { ...reading, downloading: false };
    expect(at(start + 3 * STALL_WINDOW_MS)).to.be.false;
  });
});
