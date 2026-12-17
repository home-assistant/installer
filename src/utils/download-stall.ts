import type { ReactiveController, ReactiveControllerHost } from "lit";

/**
 * Below this speed over a whole window, a download is stuck rather than slow:
 * an image of a few hundred megabytes would take hours. A fresh download
 * often goes faster, so trying again is the thing to suggest.
 */
export const STALLED_BYTES_PER_SECOND = 50_000;

/**
 * Once stuck, how much faster than the stalled speed it must go to count as
 * moving again. A download near the stalled speed would otherwise turn the
 * warning on and off, and each change is announced.
 */
export const RECOVERED_FACTOR = 2;

/** How long the speed must stay that low before the download counts as stuck */
export const STALL_WINDOW_MS = 60_000;

/** How often to look, as a stuck download reports no progress to react to */
const STALL_CHECK_MS = 5_000;

/** What the watch reads from its host each time it looks */
export interface DownloadReading {
  /** A download is running */
  downloading: boolean;
  /** Bytes downloaded so far */
  bytes: number;
  /** Bytes in the whole download */
  totalBytes: number;
}

/**
 * Whether the running download has nearly stopped: it has run for a whole
 * window and got less than the stalled speed's worth of bytes in the last
 * one. It looks before each host update, and on a timer, because a stuck
 * download sends no progress that would update the host.
 *
 * It only watches once the count has moved. Before the first bytes come, the
 * download may not have started at all, such as while Linux asks for a
 * password; a download that gets nothing fails on the client's read timeout.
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
    this._timer = window.setInterval(() => {
      if (this._check()) this.host.requestUpdate();
    }, STALL_CHECK_MS);
  }

  hostDisconnected() {
    window.clearInterval(this._timer);
    this._timer = undefined;
    this._samples = [];
    this.stalled = false;
  }

  /** Before the host renders, so it renders a change without another update */
  hostUpdate() {
    this._check();
  }

  /** Looks at the download, and returns whether `stalled` changed */
  private _check(): boolean {
    const { downloading, bytes, totalBytes } = this.read();
    if (!downloading || bytes <= 0 || bytes >= totalBytes) {
      this._samples = [];
      return this._set(false);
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
    // A stuck download must go clearly faster before it counts as moving
    const speed = this.stalled
      ? RECOVERED_FACTOR * STALLED_BYTES_PER_SECOND
      : STALLED_BYTES_PER_SECOND;
    return this._set(
      ranLongEnough && gained < (speed * STALL_WINDOW_MS) / 1000
    );
  }

  private _set(stalled: boolean): boolean {
    if (stalled === this.stalled) return false;
    this.stalled = stalled;
    return true;
  }
}
