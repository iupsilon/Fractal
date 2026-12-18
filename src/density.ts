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
 * Histogram increment sent back by a worker (densityWorker.ts), sparse: the pixels touched
 * since the last one, with their hit counts and colour sums. Merging and copying then cost
 * what was plotted, not the whole image.
 */
export interface DensityDelta {
  /** Job the worker was playing for: replies to an earlier job are dropped. */
  id: number;
  idx: Uint32Array;
  hits: Uint32Array;
  tsum: Uint32Array;
  steps: number;
  inView: number;
}

/** Memory all workers of one job may use (each holds a histogram: 12 bytes per pixel). */
const WORKER_MEMORY = 1.5e9;

/**
 * Workers shared by all density jobs, created on first use. Each plays the same source with
 * its own random numbers; a job takes the free ones while it runs and returns them when done.
 * null: workers unavailable (or failed), jobs then play on the main thread.
 */
interface Slot {
  worker: Worker;
  owner: DensityJob | null;
  /** A run is in flight (its reply may belong to an earlier owner). */
  busy: boolean;
}
let pool: Slot[] | null | undefined;
let nextJobId = 1;
/**
 * Creates a pool worker; set by main.ts (the worker bundle imports this module too, so it
 * must not import the worker itself). Unset: no workers.
 */
let workerFactory: (() => Worker) | null = null;
export function setDensityWorkerFactory(f: () => Worker): void {
  workerFactory = f;
}

function workerPool(): Slot[] | null {
  if (pool !== undefined) return pool;
  const DensityWorker = workerFactory;
  if (!DensityWorker) return null;
  const made: Slot[] = [];
  try {
    const n = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 2) - 1));
    for (let i = 0; i < n; i++) {
      const slot: Slot = { worker: DensityWorker(), owner: null, busy: false };
      slot.worker.onmessage = (e: MessageEvent<DensityDelta>) => {
        slot.busy = false;
        slot.owner?.merge(e.data);
      };
      slot.worker.onerror = () => {
        // Give up on workers for good: running jobs continue on the main thread.
        pool?.forEach((s) => {
          s.worker.terminate();
        });
        pool = null;
      };
      made.push(slot);
    }
    pool = made;
  } catch {
    made.forEach((s) => {
      s.worker.terminate();
    });
    pool = null;
  }
  return pool;
}

/** Length of one worker run (ms): short at first, so the first paint comes quickly. */
const RUN_MS = 120;
const FIRST_RUN_MS = 40;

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
  target: number;
  cap: number;
  /** Hit counts and summed colour indices (×255) per pixel; shared with recoloured copies. */
  hits: Uint32Array;
  tsum: Uint32Array;
  /** Identifies this job's runs in the worker pool. */
  readonly id = nextJobId++;
  /** Pool slots this job is using. */
  private slots: Slot[] = [];
  private disposed = false;
  /** Worker side: pixels first hit since the last runSlice (null on the main thread). */
  private touched: Uint32Array | null = null;
  private nTouched = 0;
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
    if (v) {
      // A paused job lends its workers out (an export may want them); resuming takes free ones again.
      this.release();
      this.pausedAt = now;
    } else {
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
    if (v === 1 && this.touched) this.touched[this.nTouched++] = idx;
    this.tsum[idx] += (t * 255 + 0.5) | 0;
    if (v > this.maxHits) this.maxHits = v;
    this.inView++;
    return true;
  }

  /** World (unit square) → pixel, as in curveRenderer.applyView. */
  private setView(): void {
    const p = this.params;
    const k = this.h / (2 * p.scale);
    const r = (p.rotation * Math.PI) / 180;
    this.vcr = Math.cos(r) * k;
    this.vsr = Math.sin(r) * k;
    this.vcx = p.centerX + p.centerXLo;
    this.vcy = p.centerY + p.centerYLo;
  }

  /** Worker side: never finishes by itself (the job on the main thread decides), sparse deltas. */
  unbounded(): void {
    this.target = Infinity;
    this.cap = Infinity;
    this.touched = new Uint32Array(this.w * this.h);
  }

  /** Worker side: plays for `ms`, returns what was added since the last call and clears it. */
  runSlice(id: number, ms: number): DensityDelta {
    this.setView();
    const next = this.next;
    const inView = this.inView;
    this.play(performance.now() + ms);
    const n = this.nTouched;
    const idx = this.touched!.slice(0, n);
    const hits = new Uint32Array(n);
    const tsum = new Uint32Array(n);
    for (let k = 0; k < n; k++) {
      const i = idx[k];
      hits[k] = this.hits[i];
      tsum[k] = this.tsum[i];
      this.hits[i] = 0;
      this.tsum[i] = 0;
    }
    this.nTouched = 0;
    return { id, idx, hits, tsum, steps: this.next - next, inView: this.inView - inView };
  }

  /** Adds a worker's increment. */
  merge(d: DensityDelta): void {
    if (d.id !== this.id || this.disposed || this.finished) return;
    const { hits, tsum } = this;
    let max = this.maxHits;
    for (let k = 0; k < d.idx.length; k++) {
      const i = d.idx[k];
      if (i >= hits.length) continue;
      hits[i] += d.hits[k];
      const t = hits[i];
      tsum[i] += d.tsum[k];
      if (t > max) max = t;
    }
    this.maxHits = max;
    this.next += d.steps;
    this.inView += d.inView;
    if (this.finished) this.release();
  }

  /** Hands the workers to the next job (their current run is dropped by id). */
  private release(): void {
    for (const s of this.slots) if (s.owner === this) s.owner = null;
    this.slots = [];
  }

  /** Stops using workers; call when the job is replaced before it finishes. */
  dispose(): void {
    this.disposed = true;
    this.release();
  }

  /** Starts runs on the free workers this job owns (or takes); false when there are none. */
  private dispatch(): boolean {
    const slots = workerPool();
    if (!slots) {
      this.slots = [];
      return false;
    }
    const most = Math.floor(WORKER_MEMORY / (this.w * this.h * 12));
    for (const s of slots) {
      if (this.slots.length >= most) break;
      // Only idle ones: a slot still running for an earlier job joins once that run returns.
      if (s.owner === null && !s.busy) {
        s.owner = this;
        this.slots.push(s);
        // Queued after any run still in flight for an earlier job.
        s.worker.postMessage({ type: 'start', id: this.id, params: this.params, w: this.w, h: this.h });
        s.worker.postMessage({ type: 'run', id: this.id, ms: FIRST_RUN_MS });
        s.busy = true;
      }
    }
    if (this.slots.length === 0) return false;
    for (const s of this.slots) {
      if (s.busy) continue;
      s.worker.postMessage({ type: 'run', id: this.id, ms: RUN_MS });
      s.busy = true;
    }
    return true;
  }

  /** Plays the source for up to `msBudget` ms (on workers when available), then repaints if due. */
  step(ctx: CanvasRenderingContext2D, msBudget: number): void {
    const t0 = performance.now();
    this.setView();
    if (!this.finished && !this.dispatch()) this.play(t0 + msBudget);
    const now = performance.now();
    const finished = this.finished;
    if (finished) this.release();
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
        const a = (Math.log1p(v) * norm) ** gamma;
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
