/**
 * The slice of `HTMLVideoElement` the player needs. Declared structurally so the player can be
 * unit-tested without a DOM video implementation.
 */
export interface VideoSink {
  srcObject: MediaProvider | null;
  muted: boolean;
  play?(): Promise<void> | void;
  requestVideoFrameCallback?(callback: () => void): number;
  cancelVideoFrameCallback?(handle: number): void;
}

export interface FrameMonitorOptions {
  video: VideoSink;
  /** WebRTC `framesDecoded`; `null` when the connection cannot tell. */
  framesDecoded: () => Promise<number | null>;
  onFirstFrame: () => void;
  /** No frame for `stallMs` after the first one, or no first frame within `firstFrameMs`. */
  onStall: (sawFrame: boolean) => void;
  stallMs: number;
  firstFrameMs: number;
  pollMs: number;
  now: () => number;
}

/**
 * Watches whether video frames keep arriving. Frame progress comes from
 * `requestVideoFrameCallback` where the browser has it and from the WebRTC `framesDecoded`
 * counter otherwise; the counter is also consulted before declaring a stall, so a throttled
 * frame callback alone never tears down a healthy stream.
 */
export class FrameMonitor {
  private readonly options: FrameMonitorOptions;
  private stopped = true;
  private sawFrame = false;
  private lastProgressAt = 0;
  private lastCount = 0;
  private polling = false;
  private interval: ReturnType<typeof setInterval> | null = null;
  private frameHandle: number | null = null;

  constructor(options: FrameMonitorOptions) {
    this.options = options;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.lastProgressAt = this.options.now();
    this.watchFrames();
    this.interval = setInterval(() => void this.poll(), this.options.pollMs);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    if (this.interval !== null) clearInterval(this.interval);
    this.interval = null;
    if (this.frameHandle !== null) {
      try {
        this.options.video.cancelVideoFrameCallback?.(this.frameHandle);
      } catch {
        /* the element is gone */
      }
    }
    this.frameHandle = null;
  }

  private watchFrames(): void {
    const { video } = this.options;
    if (typeof video.requestVideoFrameCallback !== 'function') return;
    const onFrame = () => {
      if (this.stopped) return;
      this.progress();
      if (!this.stopped) this.frameHandle = video.requestVideoFrameCallback!(onFrame);
    };
    this.frameHandle = video.requestVideoFrameCallback(onFrame);
  }

  private progress(): void {
    this.lastProgressAt = this.options.now();
    if (!this.sawFrame) {
      this.sawFrame = true;
      this.options.onFirstFrame();
    }
  }

  private async poll(): Promise<void> {
    if (this.stopped || this.polling) return;
    this.polling = true;
    let count: number | null = null;
    try {
      count = await this.options.framesDecoded();
    } catch {
      count = null;
    } finally {
      this.polling = false;
    }
    if (this.stopped) return;

    if (count !== null && count > this.lastCount) {
      this.lastCount = count;
      this.progress();
      if (this.stopped) return;
    }

    const limit = this.sawFrame ? this.options.stallMs : this.options.firstFrameMs;
    if (this.options.now() - this.lastProgressAt >= limit) {
      const sawFrame = this.sawFrame;
      this.stop();
      this.options.onStall(sawFrame);
    }
  }
}
