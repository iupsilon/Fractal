/**
 * Density images drawn on the 2D canvas: a point source (IFS chaos game, strange attractor,
 * Buddhabrot orbits) plots many points into a histogram of hits and summed colour indices,
 * painted with log tone mapping. The source works in "world" coordinates where the figure fits
 * the unit square (centre 0.5, 0.5), the same view mapping as the curves.
 */
import { paletteCss } from './curveRenderer';
// Type-only: params imports the sources (attractors, Buddhabrot), which extend DensityJob at load.
import type { Params } from './params';

/**
 * Without a cap a zoomed-in view (most points land off screen) would run almost forever: a job
 * stops after this many steps per wanted on-screen hit, even if the view is still sparse.
 */
const MAX_STEPS_PER_HIT = 40;

export abstract class DensityJob {
  private readonly started = performance.now();
  private finishedAt = 0;
  private pausedAt = 0;
  private pausedTotal = 0;
  /** Steps played so far (what a step is depends on the source), and hits in the view. */
  protected next = 0;
  private inView = 0;
  private painted = false;
  /** The first paint waits a little: a near-empty image would flash on every pan/zoom event. */
  private lastPaint = performance.now();
  private paintMs = 0;
  /** On-screen hits wanted (quality × pixels) and the hard cap on steps. */
  readonly target: number;
  readonly cap: number;
  /** Hit counts and summed colour indices (×255) per pixel; shared with recoloured copies. */
  readonly hits: Uint32Array;
  readonly tsum: Uint32Array;
  private maxHits = 0;
  /** Repaint while the job runs (the view); off for exports, painted once at the end. */
  previewPaints = true;
  // World → pixel mapping of the current step (see step).
  private vcr = 0;
  private vsr = 0;
  private vcx = 0;
  private vcy = 0;

  constructor(
    readonly params: Params,
    readonly colorShift: number,
    readonly w: number,
    readonly h: number,
    /** Reuse the histogram of a finished job with the same geometry: only colours changed. */
    from?: DensityJob,
    /** Upper bound on steps (exports). */
    maxPoints = Infinity,
    /** Steps per wanted hit before giving up (sources that rarely hit the view need more). */
    stepsPerHit = MAX_STEPS_PER_HIT,
  ) {
    this.target = Math.max(1, Math.round(w * h * this.quality(params)));
    this.cap = Math.min(this.target * stepsPerHit, maxPoints);
    if (from) {
      this.hits = from.hits;
      this.tsum = from.tsum;
      this.maxHits = from.maxHits;
      this.next = from.next;
      this.inView = from.inView;
      this.lastPaint = 0;
    } else {
      this.hits = new Uint32Array(w * h);
      this.tsum = new Uint32Array(w * h);
    }
  }

  /** What the picture depends on besides the view and quality (colours excluded). */
  abstract geometry(p: Params): string;

  /** Points per pixel and tone curve: each family keeps its own pair. */
  protected abstract quality(p: Params): number;
  protected abstract gamma(p: Params): number;

  /** Plays the source until `deadline` (performance.now() time) or until finished. */
  protected abstract play(deadline: number): void;

  protected get finished(): boolean {
    return this.inView >= this.target || this.next >= this.cap;
  }

  get done(): boolean {
    return this.finished && this.painted;
  }

  get progress(): number {
    return this.cap === 0 ? 1 : Math.min(1, Math.max(this.inView / this.target, this.next / this.cap));
  }

  /** Steps played so far. */
  get points(): number {
    return this.next;
  }

  get paused(): boolean {
    return this.pausedAt !== 0;
  }

  set paused(v: boolean) {
    if (v === this.paused || this.done) return;
    const now = performance.now();
    if (v) this.pausedAt = now;
    else {
      this.pausedTotal += now - this.pausedAt;
      this.pausedAt = 0;
    }
  }

  get elapsed(): number {
    return ((this.finishedAt || performance.now()) - this.started - this.pausedTotal) / 1000;
  }

  /** Same picture with other colours: true when `p` differs from this job only in colour. */
  canRecolor(p: Params, w: number, h: number): boolean {
    if (!this.finished || w !== this.w || h !== this.h || p.family !== this.params.family) return false;
    const view = (q: Params) => JSON.stringify([this.quality(q), q.centerX, q.centerY, q.centerXLo, q.centerYLo, q.scale, q.rotation]);
    return this.geometry(p) === this.geometry(this.params) && view(p) === view(this.params);
  }

  /** Adds one point in world coordinates with colour index t ∈ [0, 1]; false when off screen. */
  protected plot(x: number, y: number, t: number): boolean {
    const dx = x - this.vcx;
    const dy = y - this.vcy;
    const px = Math.floor(0.5 * this.w + this.vcr * dx + this.vsr * dy);
    const py = Math.floor(0.5 * this.h + this.vsr * dx - this.vcr * dy);
    if (px < 0 || py < 0 || px >= this.w || py >= this.h) return false;
    const idx = py * this.w + px;
    const v = ++this.hits[idx];
    this.tsum[idx] += (t * 255 + 0.5) | 0;
    if (v > this.maxHits) this.maxHits = v;
    this.inView++;
    return true;
  }

  /** Plays the source for up to `msBudget` ms, then repaints if due. */
  step(ctx: CanvasRenderingContext2D, msBudget: number): void {
    const t0 = performance.now();
    const p = this.params;
    // World (unit square) → pixel, as in curveRenderer.applyView.
    const k = this.h / (2 * p.scale);
    const r = (p.rotation * Math.PI) / 180;
    this.vcr = Math.cos(r) * k;
    this.vsr = Math.sin(r) * k;
    this.vcx = p.centerX + p.centerXLo;
    this.vcy = p.centerY + p.centerYLo;
    if (!this.finished) this.play(t0 + msBudget);
    const now = performance.now();
    const finished = this.finished;
    // Repaint no more than ~20% of the time: a paint touches every pixel.
    if (finished || (this.previewPaints && now - this.lastPaint > Math.max(120, 5 * this.paintMs))) {
      this.paint(ctx);
      const after = performance.now();
      this.paintMs = after - now;
      this.lastPaint = after;
      if (finished) {
        this.painted = true;
        this.finishedAt = after;
      }
    }
  }

  /** Log-density tone mapping, coloured by the average colour index of each pixel. */
  paint(ctx: CanvasRenderingContext2D): void {
    const { w, h, hits, tsum } = this;
    const p = this.params;
    const img = ctx.createImageData(w, h);
    const data = img.data;
    // Palette lookup table: evaluating the cosine palette per pixel would dominate.
    const LUT = 256;
    const lut = new Uint8ClampedArray(LUT * 3);
    for (let i = 0; i < LUT; i++) {
      const css = paletteCss(p, (i / (LUT - 1)) * p.colorFreq * 2 + p.colorOffset + this.colorShift);
      const [r, g, b] = css.match(/\d+/g)!.map(Number);
      lut.set([r, g, b], i * 3);
    }
    const bg = p.interior.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
    const norm = 1 / Math.log1p(Math.max(1, this.maxHits));
    const gamma = this.gamma(p);
    for (let i = 0, o = 0; i < w * h; i++, o += 4) {
      const v = hits[i];
      let r = bg[0];
      let g = bg[1];
      let b = bg[2];
      if (v > 0) {
        const a = Math.pow(Math.log1p(v) * norm, gamma);
        const li = Math.min(LUT - 1, Math.floor((tsum[i] / (v * 255)) * (LUT - 1))) * 3;
        r += (lut[li] - r) * a;
        g += (lut[li + 1] - g) * a;
        b += (lut[li + 2] - b) * a;
      }
      // Rows go top-down in ImageData, as do pixel rows here (py grows downwards).
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.putImageData(img, 0, 0);
  }
}
