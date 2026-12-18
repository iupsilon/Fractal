/**
 * "Zoom infinito" video: keyframes at scales s·2^k (k = K … 0, from the starting view down to
 * the current one) are rendered like exports, outermost first, and the frames between two of
 * them are drawn by scaling both: the outer keyframe fills the frame, the inner one (twice as
 * detailed) covers its middle. Frames are encoded with WebCodecs (VP9, else VP8) and written
 * to WebM. Only two keyframes are held at a time, so the length is limited by the encoded
 * size alone.
 */
import { defaultView, type Params } from './params';
import { ExportJob } from './export';
import { t } from './i18n';
import type { Renderer } from './renderer';
import { WebmWriter } from './webm';

export const VIDEO_FPS = 30;
/** Keyframes are rendered this much larger than the video: the outer one is upscaled up to 2/1.5. */
const KEY_OVERSIZE = 1.5;
/** Longest video side: larger views are scaled down. */
const MAX_VIDEO_SIDE = 1920;
/** Frames waiting in the encoder before rendering pauses. */
const MAX_QUEUE = 8;

const CODECS: { codec: string; webm: string }[] = [
  { codec: 'vp09.00.10.08', webm: 'V_VP9' },
  { codec: 'vp8', webm: 'V_VP8' },
];

export const videoSupported = () => typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';

/** Video size for a view of w×h: even sides, the longest at most MAX_VIDEO_SIDE. */
export function videoSize(w: number, h: number): [number, number] {
  const k = Math.min(1, MAX_VIDEO_SIDE / Math.max(w, h));
  return [Math.max(2, Math.round((w * k) / 2) * 2), Math.max(2, Math.round((h * k) / 2) * 2)];
}

/** Keyframes after the current view: zoom doublings from the starting view (at least one). */
export function videoKeyframes(p: Params): number {
  return Math.max(1, Math.ceil(Math.log2(defaultView(p).scale / p.scale) - 1e-9));
}

export class ZoomVideoJob {
  readonly width: number;
  readonly height: number;
  /** Number of the outermost keyframe (the current view is keyframe 0). */
  readonly keyframes: number;
  /** Frames between two keyframes (one zoom doubling). */
  readonly perDoubling: number;
  private readonly frameCanvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private encoder: VideoEncoder | null = null;
  private writer: WebmWriter | null = null;
  private error: unknown = null;
  /** Keyframe being rendered (counts down to 0), its job, and the last two finished. */
  private k: number;
  private keyJob: ExportJob | null = null;
  private outer: HTMLCanvasElement | null = null;
  private inner: HTMLCanvasElement | null = null;
  /** Next frame of the current interval (between keyframes k + 1 and k). */
  private frame = 0;
  private frameCount = 0;
  private ready = false;
  done = false;

  constructor(
    readonly renderer: Renderer,
    private readonly params: Params,
    readonly colorShift: number,
    viewW: number,
    viewH: number,
    doublingsPerSecond: number,
  ) {
    [this.width, this.height] = videoSize(viewW, viewH);
    this.keyframes = videoKeyframes(params);
    this.perDoubling = Math.max(2, Math.round(VIDEO_FPS / doublingsPerSecond));
    this.k = this.keyframes;
    this.frameCanvas = document.createElement('canvas');
    this.frameCanvas.width = this.width;
    this.frameCanvas.height = this.height;
    const ctx = this.frameCanvas.getContext('2d');
    if (!ctx) throw new Error(t('Il browser non riesce a creare il fotogramma del video.'));
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    this.ctx = ctx;
  }

  /** Picks a codec the browser encodes at this size (async: call once before stepping). */
  async init(): Promise<void> {
    const bitrate = Math.round(this.width * this.height * VIDEO_FPS * 0.15);
    for (const c of CODECS) {
      const config: VideoEncoderConfig = { codec: c.codec, width: this.width, height: this.height, bitrate, framerate: VIDEO_FPS };
      const support = await VideoEncoder.isConfigSupported(config).catch(() => null);
      if (!support?.supported) continue;
      this.writer = new WebmWriter(this.width, this.height, c.webm);
      const writer = this.writer;
      this.encoder = new VideoEncoder({
        output: (chunk) => writer.add(chunk),
        error: (e) => (this.error = e),
      });
      this.encoder.configure(config);
      this.ready = true;
      return;
    }
    throw new Error(t('Questo browser non sa codificare video VP9 o VP8.'));
  }

  /** Total frames of the video. */
  get totalFrames(): number {
    return this.keyframes * this.perDoubling + 1;
  }

  /** Keyframes finished, plus the share of the one in progress, over all of them. */
  get progress(): number {
    const doneKeys = this.keyframes - this.k + (this.keyJob ? this.keyJob.job.progress : 0);
    return Math.min(1, doneKeys / (this.keyframes + 1));
  }

  /** Keyframe in progress, counted from the outermost (1-based). */
  get keyframeNumber(): number {
    return Math.min(this.keyframes + 1, this.keyframes - this.k + 1);
  }

  get encodedBytes(): number {
    return this.writer?.bytes ?? 0;
  }

  /** GPU work (export tiles) and frame drawing; returns work units used. */
  step(budget: number): number {
    if (this.error) throw this.error;
    if (!this.ready || this.done) return 0;
    // Frames of the finished interval go out before the next keyframe is rendered.
    if (this.inner && this.frame < this.framesInInterval()) {
      this.emitFrames();
      return 0;
    }
    if (this.k < 0) {
      this.done = true;
      return 0;
    }
    if (!this.keyJob) {
      const p = structuredClone(this.params);
      p.scale = this.params.scale * 2 ** this.k;
      const kw = Math.round(this.width * KEY_OVERSIZE);
      const kh = Math.round(this.height * KEY_OVERSIZE);
      // Histogram colours from the current view for every keyframe: one mapping from counts to
      // colours, so the blended keyframes match and colours stay put while zooming.
      this.keyJob = new ExportJob(this.renderer, p, this.colorShift, kw, kh, 1, this.params);
    }
    const used = this.keyJob.step(budget);
    if (this.keyJob.job.done) {
      this.keyJob.dispose();
      this.outer = this.inner;
      this.inner = this.keyJob.out;
      this.keyJob = null;
      this.frame = 0;
      this.k--;
    }
    return used;
  }

  /**
   * Frames in the interval that just got its inner keyframe: the outermost keyframe alone
   * gives no interval; the last interval also includes its end frame (the current view).
   */
  private framesInInterval(): number {
    if (!this.outer) return 0;
    return this.perDoubling + (this.k < 0 ? 1 : 0);
  }

  /** Draws and encodes frames for a few milliseconds, while the encoder keeps up. */
  private emitFrames(): void {
    const encoder = this.encoder!;
    const until = performance.now() + 8;
    const n = this.framesInInterval();
    while (this.frame < n && performance.now() < until && encoder.encodeQueueSize < MAX_QUEUE) {
      // Zoom factor of this frame relative to the inner keyframe: 2 → 1 across the interval.
      const f = 2 ** (1 - this.frame / this.perDoubling);
      const W = this.width;
      const H = this.height;
      const draw = (img: HTMLCanvasElement, rel: number) => {
        const w = W * rel;
        const h = H * rel;
        this.ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
      };
      // The frame shows scale s_inner·f: a keyframe of scale s spans s / (s_inner·f) of it.
      draw(this.outer!, 2 / f);
      draw(this.inner!, 1 / f);
      const timestamp = Math.round((this.frameCount * 1e6) / VIDEO_FPS);
      const vf = new VideoFrame(this.frameCanvas, { timestamp, duration: Math.round(1e6 / VIDEO_FPS) });
      encoder.encode(vf, { keyFrame: this.frameCount % (2 * VIDEO_FPS) === 0 });
      vf.close();
      this.frame++;
      this.frameCount++;
    }
  }

  /** Flushes the encoder and returns the WebM file. */
  async finish(): Promise<Blob> {
    try {
      await this.encoder!.flush();
      if (this.error) throw this.error;
      return this.writer!.finish();
    } finally {
      if (this.encoder!.state !== 'closed') this.encoder!.close();
    }
  }

  cancel(): void {
    this.keyJob?.dispose();
    this.keyJob = null;
    if (this.encoder && this.encoder.state !== 'closed') this.encoder.close();
    this.done = true;
  }
}
