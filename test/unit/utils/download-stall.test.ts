import { expect } from "@open-wc/testing";
import type { ReactiveController, ReactiveControllerHost } from "lit";
import {
  DownloadStallWatch,
  STALLED_BYTES_PER_SECOND,
  STALL_WINDOW_MS,
} from "../../../src/utils/download-stall.js";

const SECOND = 1000;
/** Bytes at exactly the stalled speed over a whole window */
const WINDOW_AT_STALL = (STALLED_BYTES_PER_SECOND * STALL_WINDOW_MS) / SECOND;

describe("DownloadStallWatch", () => {
  const realNow = Date.now;
  let now = 0;
  let reading = { downloading: true, bytes: 0 };
  let updates = 0;
  let watch: DownloadStallWatch;

  /** Time passes, the host reads `bytes`, and the watch looks */
  function at(ms: number, bytes = reading.bytes) {
    now = ms;
    reading = { ...reading, bytes };
    watch.hostUpdated();
    return watch.stalled;
  }

  beforeEach(() => {
    now = 1_000_000;
    reading = { downloading: true, bytes: 0 };
    updates = 0;
    Date.now = () => now;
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
  });

  it("calls a download stuck once it got next to nothing for a whole window", () => {
    const start = now;
    expect(at(start, 0)).to.be.false;
    expect(at(start + 30 * SECOND, 1000)).to.be.false;
    expect(at(start + STALL_WINDOW_MS - SECOND, 2000)).to.be.false;
    expect(at(start + STALL_WINDOW_MS, 3000)).to.be.true;
    expect(updates).to.equal(1);
  });

  it("calls it stuck with no progress at all, as a stuck download reports none", () => {
    const start = now;
    at(start, 5_000_000);
    expect(at(start + STALL_WINDOW_MS)).to.be.true;
  });

  it("leaves a slow download alone that still gets somewhere", () => {
    const start = now;
    at(start, 0);
    for (let s = 5; s <= 180; s += 5) {
      const bytes = 2 * STALLED_BYTES_PER_SECOND * s;
      expect(at(start + s * SECOND, bytes), `${s}s`).to.be.false;
    }
  });

  it("judges by the last window, not the whole download", () => {
    const start = now;
    at(start, 0);
    // Fast at first, then stuck
    at(start + 10 * SECOND, 500_000_000);
    expect(at(start + 10 * SECOND + STALL_WINDOW_MS - SECOND)).to.be.false;
    expect(at(start + 10 * SECOND + STALL_WINDOW_MS)).to.be.true;

    // Going again clears it, once the window holds enough
    const resumed = start + 10 * SECOND + STALL_WINDOW_MS;
    expect(at(resumed + SECOND, 500_000_000 + WINDOW_AT_STALL)).to.be.false;
    expect(updates).to.equal(2);
  });

  it("starts over for a new download, and stops looking when none runs", () => {
    const start = now;
    at(start, 1_000_000);
    expect(at(start + STALL_WINDOW_MS)).to.be.true;

    // Try again downloads from zero, which must get a whole window first
    expect(at(start + STALL_WINDOW_MS + SECOND, 0)).to.be.false;
    expect(at(start + 2 * STALL_WINDOW_MS)).to.be.false;
    expect(at(start + 2 * STALL_WINDOW_MS + SECOND)).to.be.true;

    reading = { downloading: false, bytes: 0 };
    expect(at(start + 3 * STALL_WINDOW_MS)).to.be.false;
  });
});
