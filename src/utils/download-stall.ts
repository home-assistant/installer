import type { ReactiveController, ReactiveControllerHost } from "lit";

/**
 * Below this speed over a whole window, a download is stuck rather than slow:
 * an image of a few hundred megabytes would take hours. A fresh download
 * usually goes at full speed again, so trying again is the thing to suggest.
 */
export const STALLED_BYTES_PER_SECOND = 50_000;

/** How long the speed must stay that low before the download counts as stuck */
export const STALL_WINDOW_MS = 60_000;

/** How often to look, as a stuck download reports no progress to react to */
const STALL_CHECK_MS = 5_000;

/** What the watch reads from its host each time it looks */
export interface DownloadReading {
  /** A download is running and counts its bytes */
  downloading: boolean;
  /** Bytes downloaded so far */
  bytes: number;
}

/**
 * Whether the running download has nearly stopped: it has run for a whole
 * window and got less than the stalled speed's worth of bytes in the last
 * one. It looks whenever the host updates, and on a timer, because a stuck
 * download sends no progress that would update the host.
 */
export class DownloadStallWatch implements ReactiveController {
  stalled = false;

  /** When the byte count last changed, oldest first, back to the window */
  private _samples: { time: number; bytes: number }[] = [];
  private _timer?: number;

  constructor(
    private readonly host: ReactiveControllerHost,
    private readonly read: () => DownloadReading
  ) {
    host.addController(this);
  }

  hostConnected() {
    this._timer = window.setInterval(() => this._check(), STALL_CHECK_MS);
  }

  hostDisconnected() {
    window.clearInterval(this._timer);
    this._timer = undefined;
    this._samples = [];
    this.stalled = false;
  }

  hostUpdated() {
    this._check();
  }

  private _check() {
    const { downloading, bytes } = this.read();
    if (!downloading) {
      this._samples = [];
      this._set(false);
      return;
    }

    const now = Date.now();
    const samples = this._samples;
    const last = samples[samples.length - 1];
    // Fewer bytes than before is a new download, which starts the count over
    if (last && bytes < last.bytes) samples.length = 0;
    if (samples[samples.length - 1]?.bytes !== bytes) {
      samples.push({ time: now, bytes });
    }

    // Keep the last sample from before the window: the count at its start
    const windowStart = now - STALL_WINDOW_MS;
    while ((samples[1]?.time ?? Infinity) <= windowStart) samples.shift();

    // There is one at least: the one just pushed, or one with these bytes
    const first = samples[0]!;
    const ranLongEnough = first.time <= windowStart;
    const gained = bytes - first.bytes;
    this._set(
      ranLongEnough &&
        gained < (STALLED_BYTES_PER_SECOND * STALL_WINDOW_MS) / 1000
    );
  }

  private _set(stalled: boolean) {
    if (stalled === this.stalled) return;
    this.stalled = stalled;
    this.host.requestUpdate();
  }
}
