/**
 * Growth models on a unit-square grid: diffusion-limited aggregation (DLA) and Eden growth.
 * DLA launches random walkers that stick on contact with the cluster (fractal, D ≈ 1.71 in 2D);
 * Eden adds random boundary cells (compact, rounded cluster).
 */
import { BaseCanvasJob } from './canvasJob';
import { paletteRgb } from './curveRenderer';
import { t } from './i18n';
import type { Params } from './params';
import { mulberry32 } from './rng';

export type GrowthKind = 'DLA' | 'Eden';

/**
 * Pure growth simulation on an n×n grid (centred). Grid values are 0 for empty, 1…255 for the
 * normalized arrival time of a cell (drives the colour). Deterministic for a given seed.
 */
export class GrowthSim {
  readonly grid: Uint8Array;
  alive = 0;
  saturated = false;
  readonly target: number;
  /** Largest distance (in cells) of an occupied cell from the centre. */
  radius = 0;
  private readonly rand: () => number;
  private readonly cx: number;
  private readonly cy: number;
  private readonly kind: GrowthKind;
  // DLA walker state.
  private walking = false;
  private wx = 0;
  private wy = 0;
  private walkLimit = 0;
  private walkSteps = 0;
  private readonly maxWalkSteps: number;
  // Eden frontier (indices into grid).
  private frontier: number[] = [];
  private inFrontier: Uint8Array;

  constructor(n: number, target: number, seed: number, kind: GrowthKind) {
    this.grid = new Uint8Array(n * n);
    this.inFrontier = new Uint8Array(n * n);
    this.target = Math.max(2, Math.min(target, n * n - 1));
    this.rand = mulberry32(seed * 2654435761 + (kind === 'Eden' ? 17 : 1));
    this.cx = (n - 1) / 2;
    this.cy = (n - 1) / 2;
    this.kind = kind;
    this.maxWalkSteps = Math.max(20_000, n * n * 4);
    const c = Math.floor(this.cy) * n + Math.floor(this.cx);
    this.grid[c] = 1;
    this.alive = 1;
    this.radius = 0;
    if (kind === 'Eden') this.addFrontierNeighbours(c);
  }

  get n(): number {
    return Math.round(Math.sqrt(this.grid.length));
  }

  private addFrontierNeighbours(idx: number): void {
    const n = this.n;
    const x = idx % n;
    const y = (idx / n) | 0;
    const add = (nx: number, ny: number) => {
      if (nx < 0 || ny < 0 || nx >= n || ny >= n) return;
      const j = ny * n + nx;
      if (this.grid[j] || this.inFrontier[j]) return;
      this.inFrontier[j] = 1;
      this.frontier.push(j);
    };
    add(x - 1, y);
    add(x + 1, y);
    add(x, y - 1);
    add(x, y + 1);
  }

  private launchWalker(): void {
    const n = this.n;
    const r = this.radius + 4;
    // Walkers die after a short excursion past the cluster: keeps DLA fast without changing shape.
    this.walkLimit = Math.min(n * 0.5 - 1, r + 20);
    if (r >= n * 0.45) {
      this.saturated = true;
      this.walking = false;
      return;
    }
    const a = this.rand() * Math.PI * 2;
    this.wx = Math.max(0, Math.min(n - 1, Math.round(this.cx + Math.cos(a) * r)));
    this.wy = Math.max(0, Math.min(n - 1, Math.round(this.cy + Math.sin(a) * r)));
    this.walkSteps = 0;
    this.walking = true;
  }

  /** Advances DLA by at most `maxSteps` random-walk steps; returns steps taken. */
  stepDLA(maxSteps: number): number {
    if (this.kind !== 'DLA' || this.alive >= this.target || this.saturated) return 0;
    const n = this.n;
    let steps = 0;
    while (steps < maxSteps && this.alive < this.target && !this.saturated) {
      if (!this.walking) this.launchWalker();
      if (!this.walking) break;
      // One random step (4 directions, no stay).
      const r = this.rand();
      const dir = (r * 4) | 0;
      if (dir === 0) this.wx++;
      else if (dir === 1) this.wx--;
      else if (dir === 2) this.wy++;
      else this.wy--;
      steps++;
      this.walkSteps++;
      if (this.wx < 0 || this.wy < 0 || this.wx >= n || this.wy >= n || this.walkSteps > this.maxWalkSteps) {
        this.walking = false;
        continue;
      }
      const dcx = this.wx - this.cx;
      const dcy = this.wy - this.cy;
      const dist = Math.hypot(dcx, dcy);
      if (dist > this.walkLimit) {
        this.walking = false;
        continue;
      }
      const i = this.wy * n + this.wx;
      if (this.grid[i]) {
        this.walking = false;
        continue;
      }
      // Stick if any 4-neighbour is occupied.
      const stuck =
        (this.wx > 0 && this.grid[i - 1]) ||
        (this.wx + 1 < n && this.grid[i + 1]) ||
        (this.wy > 0 && this.grid[i - n]) ||
        (this.wy + 1 < n && this.grid[i + n]);
      if (!stuck) continue;
      this.grid[i] = Math.min(255, 1 + Math.floor((this.alive / this.target) * 254));
      this.alive++;
      this.radius = Math.max(this.radius, dist);
      this.walking = false;
    }
    return steps;
  }

  /** Advances Eden by up to `maxCells` cells; returns cells added. */
  stepEden(maxCells: number): number {
    if (this.kind !== 'Eden' || this.alive >= this.target) return 0;
    const n = this.n;
    let added = 0;
    while (added < maxCells && this.alive < this.target && this.frontier.length > 0) {
      const k = (this.rand() * this.frontier.length) | 0;
      const idx = this.frontier[k];
      const last = this.frontier.pop()!;
      if (k < this.frontier.length) this.frontier[k] = last;
      this.inFrontier[idx] = 0;
      if (this.grid[idx]) continue;
      this.grid[idx] = Math.min(255, 1 + Math.floor((this.alive / this.target) * 254));
      this.alive++;
      added++;
      const x = idx % n;
      const y = (idx / n) | 0;
      this.radius = Math.max(this.radius, Math.hypot(x - this.cx, y - this.cy));
      this.addFrontierNeighbours(idx);
    }
    if (this.frontier.length === 0) this.saturated = true;
    return added;
  }
}

/** Applies the curveRenderer view transform (unit square, y up) to the canvas context. */
function applyView(ctx: CanvasRenderingContext2D, w: number, h: number, p: Params): number {
  const k = h / (2 * p.scale);
  ctx.setTransform(k, 0, 0, -k, w / 2, h / 2);
  ctx.rotate((-p.rotation * Math.PI) / 180);
  ctx.translate(-(p.centerX + p.centerXLo), -(p.centerY + p.centerYLo));
  return k;
}

/** Progressive DLA/Eden growth, painted into the unit square on the 2D canvas. */
export class GrowthJob extends BaseCanvasJob {
  private readonly sim: GrowthSim;
  private readonly n: number;
  private readonly gridCanvas: HTMLCanvasElement;
  private lastPaint = 0;
  private paintedParticles = -1;
  private readonly kind: GrowthKind;

  constructor(p: Params, colorShift: number, w: number, h: number) {
    super(p, colorShift, w, h);
    this.kind = p.growth === 'Eden' ? 'Eden' : 'DLA';
    // Grid size follows the viewport, enlarged when a large requested cluster would not fit
    // (DLA saturates at radius 0.45n, so its grid grows sublinearly with the particle count).
    const view = Math.max(96, Math.min(360, Math.round(Math.min(w, h) * 0.75)));
    const need =
      this.kind === 'DLA'
        ? Math.ceil(360 * ((p.growthParticles * 1.1) / 4616) ** 0.813)
        : Math.ceil(Math.sqrt(p.growthParticles * 1.3));
    const maxN = this.kind === 'DLA' ? 600 : 512;
    this.n = Math.max(96, Math.min(maxN, Math.max(view, need)));
    this.sim = new GrowthSim(this.n, p.growthParticles, p.patternSeed, this.kind);
    this.gridCanvas = document.createElement('canvas');
    this.gridCanvas.width = this.n;
    this.gridCanvas.height = this.n;
    this.info = `${this.kind} · ${this.sim.target.toLocaleString()} ${t('particelle')}`;
  }

  step(ctx: CanvasRenderingContext2D, ms: number): void {
    const t0 = performance.now();
    if (this.kind === 'DLA') {
      while (this.sim.alive < this.sim.target && !this.sim.saturated && performance.now() - t0 < ms) {
        this.sim.stepDLA(6000);
      }
    } else {
      while (this.sim.alive < this.sim.target && !this.sim.saturated && performance.now() - t0 < ms) {
        this.sim.stepEden(1500);
      }
    }
    const done = this.sim.alive >= this.sim.target || this.sim.saturated;
    this.progress = done ? 1 : Math.min(1, this.sim.alive / this.sim.target);
    const stopped = this.sim.saturated && this.sim.alive < this.sim.target;
    this.info = stopped
      ? `${this.kind} · ${this.sim.alive.toLocaleString()} / ${this.sim.target.toLocaleString()} · ${t('saturato')}`
      : `${this.kind} · ${this.sim.alive.toLocaleString()} ${t('particelle')}`;
    const now = performance.now();
    if (done || now - this.lastPaint > 160) {
      this.lastPaint = now;
      this.paint(ctx);
    }
    if (done) this.finish();
  }

  /** Draws the current cluster in world coordinates [0,1]² using the view mapping. */
  private paint(ctx: CanvasRenderingContext2D): void {
    const p = this.params;
    if (this.paintedParticles === this.sim.alive) return;
    this.paintedParticles = this.sim.alive;
    const n = this.n;
    const gctx = this.gridCanvas.getContext('2d')!;
    const img = gctx.createImageData(n, n);
    const d = img.data;
    const bg = p.interior.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
    const grid = this.sim.grid;
    const LUT = 256;
    const lut = new Uint8Array(LUT * 3);
    for (let i = 0; i < LUT; i++) {
      const [r, g, b] = paletteRgb(p, (i / (LUT - 1)) * p.colorFreq * 2 + p.colorOffset + this.colorShift);
      lut[3 * i] = r;
      lut[3 * i + 1] = g;
      lut[3 * i + 2] = b;
    }
    for (let y = 0; y < n; y++) {
      // Image row 0 is the top: grid row n-1 is world y=1.
      const gy = n - 1 - y;
      for (let x = 0; x < n; x++) {
        const v = grid[gy * n + x];
        const o = (y * n + x) * 4;
        if (v) {
          d[o] = lut[3 * v];
          d[o + 1] = lut[3 * v + 1];
          d[o + 2] = lut[3 * v + 2];
        } else {
          d[o] = bg[0];
          d[o + 1] = bg[1];
          d[o + 2] = bg[2];
        }
        d[o + 3] = 255;
      }
    }
    gctx.putImageData(img, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = `rgb(${bg.join(' ')})`;
    ctx.fillRect(0, 0, this.w, this.h);
    applyView(ctx, this.w, this.h, p);
    ctx.imageSmoothingEnabled = false;
    // Flip vertically so the image's top row lands at world y = 1 (screen top).
    ctx.save();
    ctx.translate(0, 1);
    ctx.scale(1, -1);
    ctx.drawImage(this.gridCanvas, 0, 0, 1, 1);
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
}
