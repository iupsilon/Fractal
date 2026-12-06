import { effectiveIter, isDeep, isDoubleFloat, isExt, isFractionalPower } from './deep';
import { FRACTAL_TYPES, isMagnet, isRootFinding, isTranscendental, shades3d, type Params } from './params';

export interface Tile {
  x: number;
  y: number;
  w: number;
  h: number;
  samples: number;
  /** Histogram probe tile (histogram.ts): drawn with Renderer.drawProbe, in probe pixels. */
  probe?: boolean;
  probeLast?: boolean;
}

/** Newton iterations (complex pow/div with transcendentals) cost several escape-time ones. */
const iterWeight = (p: Params) =>
  (isRootFinding(p.type) ? 3 : isMagnet(p.type) || isTranscendental(p.type) ? 2 : isDeep(p) ? (isFractionalPower(p) ? 6 : isExt(p) ? 4 : 2) : 1) *
  // Double-float: each operation becomes ~10–20 float ones (Gorgo adds a series for sin/cos).
  (isDoubleFloat(p) ? (p.type === FRACTAL_TYPES.Gorgo ? 30 : 10) : 1) *
  // 3D look tracks the orbit derivative: about 40% more work per iteration.
  (shades3d(p) ? 1.4 : 1);

/** Rough GPU work of a tile, in "iteration units"; the pacer budgets frames in these units. */
export function tileCost(t: Tile, p: Params): number {
  return t.w * t.h * t.samples * t.samples * effectiveIter(p) * iterWeight(p);
}

/** Smaller tiles for expensive settings, so one tile stays well under a frame. */
export function tileSizeFor(p: Params, samples: number): number {
  const cost = samples * samples * effectiveIter(p) * iterWeight(p);
  // Smallest tiles for deep views with ~1e5 iterations: the pacer cannot split a tile.
  if (cost <= 4000) return 256;
  if (cost <= 32000) return 128;
  if (cost <= 256000) return 64;
  if (cost <= 1_000_000) return 32;
  return 16;
}

/** One pass per entry of `passes` (samples per pass), tiles ordered from the centre outwards. */
export function planTiles(width: number, height: number, size: number, passes: number[]): Tile[] {
  const cx = width / 2;
  const cy = height / 2;
  const grid: Omit<Tile, 'samples'>[] = [];
  for (let y = 0; y < height; y += size) {
    for (let x = 0; x < width; x += size) {
      grid.push({ x, y, w: Math.min(size, width - x), h: Math.min(size, height - y) });
    }
  }
  const dist = (t: Omit<Tile, 'samples'>) => Math.hypot(t.x + t.w / 2 - cx, t.y + t.h / 2 - cy);
  grid.sort((a, b) => dist(a) - dist(b));
  return passes.flatMap((samples) => grid.map((t) => ({ ...t, samples })));
}

/**
 * A render split into tiles that the frame loop consumes a few at a time.
 * Holds a snapshot of the parameters, so later edits never mix into a running job.
 */
export class RenderJob {
  private readonly started = performance.now();
  private finishedAt = 0;
  private pausedAt = 0;
  private pausedTotal = 0;
  private next = 0;

  constructor(
    readonly tiles: Tile[],
    readonly params: Params,
    readonly colorShift: number,
    /** Histogram colouring: view whose escape counts set the colours (probe tiles render it). */
    readonly histFrom: Params = params,
  ) {}

  get done(): boolean {
    return this.next >= this.tiles.length;
  }

  get progress(): number {
    return this.tiles.length === 0 ? 1 : this.next / this.tiles.length;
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

  /** Seconds spent rendering, pauses excluded. */
  get elapsed(): number {
    const end = this.finishedAt || performance.now();
    return (end - this.started - this.pausedTotal) / 1000;
  }

  /** The job starts with a one-sample pass over the image (probe tiles aside): adaptive AA guide. */
  get previewed(): boolean {
    const first = this.tiles.find((t) => !t.probe);
    return !!first && first.samples === 1 && this.tiles.some((t) => t.samples > 1);
  }

  peek(): Tile | undefined {
    return this.tiles[this.next];
  }

  take(): Tile | undefined {
    const t = this.tiles[this.next];
    if (t) this.next++;
    if (this.done && !this.finishedAt) this.finishedAt = performance.now();
    return t;
  }
}

/**
 * Keeps at most one batch of tiles in flight on the GPU (fence per batch) and sizes batches
 * by measured completion time. Without this, queued GPU work cannot be interrupted by Esc
 * and a heavy batch can freeze the tab or trigger a driver reset.
 */
export class GpuPacer {
  /** Work units per batch; adapts towards ~one frame of GPU time. */
  budget = 2e7;
  private fence: WebGLSync | null = null;
  private submittedAt = 0;
  private lastReady = 0;
  /** Smoothed rAF interval: completion can only be observed once per frame. */
  private frameMs = 16.7;

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /** False while the previous batch is still running. */
  ready(now: number): boolean {
    if (this.lastReady) this.frameMs = 0.9 * this.frameMs + 0.1 * Math.min(100, now - this.lastReady);
    this.lastReady = now;
    if (!this.fence) return true;
    const gl = this.gl;
    if (gl.clientWaitSync(this.fence, 0, 0) === gl.TIMEOUT_EXPIRED) return false;
    gl.deleteSync(this.fence);
    this.fence = null;
    // Done by the next frame: room for more. Took several frames: too much at once.
    const frames = (now - this.submittedAt) / this.frameMs;
    if (frames > 2.5) this.budget *= 0.5;
    else if (frames < 1.5) this.budget *= 1.3;
    this.budget = Math.min(1e11, Math.max(1e5, this.budget));
    return true;
  }

  submitted(now: number): void {
    const gl = this.gl;
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    this.submittedAt = now;
  }

  /** After a context loss the old fence is meaningless. */
  reset(): void {
    this.fence = null;
  }
}
