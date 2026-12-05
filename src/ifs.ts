/**
 * Iterated function systems (Barnsley's ferns, trees, leaves…) and fractal flames drawn with
 * the chaos game:
 * a point jumps through randomly chosen affine maps and lands, after a few steps, on the
 * attractor. Hits are accumulated in a density histogram and shown with log tone mapping,
 * flame-style: each point also carries a colour index that drifts towards the colour of the
 * map that moved it, so every part of the shape (stem, leaflets…) gets its own hue.
 */
import { paletteCss } from './curveRenderer';
import type { BoxPoint } from './dimension';
import type { Params } from './params';

/** x' = a·x + b·y + e, y' = c·x + d·y + f, chosen with probability p. */
export interface AffineMap {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
  p: number;
  /**
   * Flames: weights of the nonlinear variations (VARIATIONS order) applied after the affine
   * part. Absent = plain affine map.
   */
  v?: number[];
}

/**
 * Nonlinear variations of the fractal-flame algorithm (Draves & Reckase). Input is the affine
 * image (x, y); θ = atan2(x, y) as in the paper.
 */
export const VARIATIONS = [
  'lineare',
  'sinusoidale',
  'sferica',
  'vortice',
  'ferro di cavallo',
  'polare',
  'cuore',
  'disco',
  'spirale',
  'iperbolica',
  'fazzoletto',
] as const;

let VX = 0;
let VY = 0;
/** Weighted sum of the variations of (x, y), into VX, VY (no allocation in the hot loop). */
function applyVariations(w: number[], x: number, y: number): void {
  const r2 = x * x + y * y + 1e-12;
  const r = Math.sqrt(r2);
  const th = Math.atan2(x, y);
  let ox = 0;
  let oy = 0;
  for (let i = 0; i < w.length; i++) {
    const k = w[i];
    if (k === 0) continue;
    let vx: number;
    let vy: number;
    switch (i) {
      case 0: vx = x; vy = y; break;
      case 1: vx = Math.sin(x); vy = Math.sin(y); break;
      case 2: vx = x / r2; vy = y / r2; break;
      case 3: { const s = Math.sin(r2), c = Math.cos(r2); vx = x * s - y * c; vy = x * c + y * s; break; }
      case 4: vx = ((x - y) * (x + y)) / r; vy = (2 * x * y) / r; break;
      case 5: vx = th / Math.PI; vy = r - 1; break;
      case 6: vx = r * Math.sin(th * r); vy = -r * Math.cos(th * r); break;
      case 7: vx = (th / Math.PI) * Math.sin(Math.PI * r); vy = (th / Math.PI) * Math.cos(Math.PI * r); break;
      case 8: vx = (Math.cos(th) + Math.sin(r)) / r; vy = (Math.sin(th) - Math.cos(r)) / r; break;
      case 9: vx = Math.sin(th) / r; vy = r * Math.cos(th); break;
      default: vx = r * Math.sin(th + r); vy = r * Math.cos(th - r); break;
    }
    ox += k * vx;
    oy += k * vy;
  }
  VX = ox;
  VY = oy;
}

export interface IfsDef {
  maps: AffineMap[];
  /** Exact similarity dimension, when all maps are similarities. */
  dimension?: number;
  dimensionNote: string;
}

const m = (a: number, b: number, c: number, d: number, e: number, f: number, p: number): AffineMap => ({ a, b, c, d, e, f, p });
const LOG = Math.log;

/** n copies scaled by r around the given offsets (similarities, equal weights). */
function copies(r: number, offsets: [number, number][]): AffineMap[] {
  return offsets.map(([e, f]) => m(r, 0, 0, r, e, f, 1 / offsets.length));
}

const hexagon: [number, number][] = [[0, 0]];
for (let i = 0; i < 6; i++) hexagon.push([(2 / 3) * Math.cos((i * Math.PI) / 3), (2 / 3) * Math.sin((i * Math.PI) / 3)]);
const carpet: [number, number][] = [];
for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) if (i !== 1 || j !== 1) carpet.push([(2 * i) / 3, (2 * j) / 3]);

export const IFS_DEFS: Record<string, IfsDef> = {
  'Felce di Barnsley': {
    maps: [
      m(0, 0, 0, 0.16, 0, 0, 0.01),
      m(0.85, 0.04, -0.04, 0.85, 0, 1.6, 0.85),
      m(0.2, -0.26, 0.23, 0.22, 0, 1.6, 0.07),
      m(-0.15, 0.28, 0.26, 0.24, 0, 0.44, 0.07),
    ],
    dimensionNote: 'Le trasformazioni non sono similitudini: non c’è una formula esatta. Stime in letteratura ≈ 1.8.',
  },
  'Felce mutante': {
    maps: [
      m(0, 0, 0, 0.25, 0, -0.4, 0.02),
      m(0.95, 0.005, -0.005, 0.93, -0.002, 0.5, 0.84),
      m(0.035, -0.2, 0.16, 0.04, -0.09, 0.02, 0.07),
      m(-0.04, 0.2, 0.16, 0.04, 0.083, 0.12, 0.07),
    ],
    dimensionNote: 'Variante “Cyclosorus” della felce di Barnsley: foglioline sottili e fitte.',
  },
  'Albero': {
    maps: [
      m(0.05, 0, 0, 0.6, 0, 0, 0.1),
      m(0.05, 0, 0, -0.5, 0, 1, 0.1),
      m(0.46, -0.321, 0.386, 0.383, 0, 0.6, 0.2),
      m(0.47, -0.154, 0.171, 0.423, 0, 1.1, 0.2),
      m(0.43, 0.275, -0.26, 0.476, 0, 1, 0.2),
      m(0.421, 0.257, -0.353, 0.306, 0, 0.7, 0.2),
    ],
    dimensionNote: 'Albero di Barnsley: tronco e quattro chiome ridotte e ruotate.',
  },
  'Foglia d’acero': {
    maps: [
      m(0.14, 0.01, 0, 0.51, -0.08, -1.31, 0.1),
      m(0.43, 0.52, -0.45, 0.5, 1.49, -0.75, 0.35),
      m(0.45, -0.49, 0.47, 0.47, -1.62, -0.74, 0.35),
      m(0.49, 0, 0, 0.51, 0.02, 1.62, 0.2),
    ],
    dimensionNote: 'Quattro trasformazioni affini: picciolo, due lobi laterali e lobo centrale.',
  },
  'Ramo a spirale': {
    maps: [
      m(0.787879, -0.424242, 0.242424, 0.859848, 1.758647, 1.408065, 0.9),
      m(-0.121212, 0.257576, 0.151515, 0.05303, -6.721654, 1.377236, 0.05),
      m(0.181818, -0.136364, 0.090909, 0.181818, 6.086107, 1.568035, 0.05),
    ],
    dimensionNote: 'Una rotazione con riduzione lenta avvolge la spirale; due mappe piccole fanno i rametti.',
  },
  'Fiocco di cristallo': {
    maps: copies(1 / 3, hexagon),
    dimension: LOG(7) / LOG(3),
    dimensionNote: '7 copie in scala 1/3: log 7 / log 3 ≈ 1.771',
  },
  'Triangolo di Sierpiński': {
    maps: copies(0.5, [
      [0, 0],
      [0.5, 0],
      [0.25, Math.sqrt(3) / 4],
    ]),
    dimension: LOG(3) / LOG(2),
    dimensionNote: '3 copie in scala 1/2: log 3 / log 2 ≈ 1.585',
  },
  'Tappeto di Sierpiński': {
    maps: copies(1 / 3, carpet),
    dimension: LOG(8) / LOG(3),
    dimensionNote: '8 copie in scala 1/3: log 8 / log 3 ≈ 1.893',
  },
  'Drago (IFS)': {
    maps: [m(0.5, -0.5, 0.5, 0.5, 0, 0, 0.5), m(-0.5, -0.5, 0.5, -0.5, 1, 0, 0.5)],
    dimension: 2,
    dimensionNote: '2 copie in scala 1/√2: log 2 / log √2 = 2 (il bordo ha D ≈ 1.5236)',
  },
};

export const DEFAULT_IFS = 'Felce di Barnsley';

/** Flames generated from a seed: the first uses params.flameSeed, the others fixed seeds. */
export const FLAME_RANDOM = 'Fiamma (dal seme)';
export const FLAME_PRESETS: Record<string, number> = {
  'Fiamma: spirale': 5,
  'Fiamma: nebulosa': 13,
  'Fiamma: anelli': 23,
  'Fiamma: farfalla': 37,
};
export const IFS_NAMES = [...Object.keys(IFS_DEFS), FLAME_RANDOM, ...Object.keys(FLAME_PRESETS)];
export const isFlame = (name: string) => name === FLAME_RANDOM || name in FLAME_PRESETS;

/** Small fast seeded generator (mulberry32). */
function seeded(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let q = Math.imul(s ^ (s >>> 15), 1 | s);
    q = (q + Math.imul(q ^ (q >>> 7), 61 | q)) ^ q;
    return ((q ^ (q >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A random flame: 3–4 contractive-ish affine maps, each followed by one or two variations.
 * Degenerate draws (collapsing to a point or flying off) are rejected and drawn again.
 */
function makeFlame(seed: number): IfsDef {
  for (let attempt = 0; attempt < 50; attempt++) {
    const rnd = seeded(seed * 7919 + attempt);
    const u = (lo: number, hi: number) => lo + rnd() * (hi - lo);
    const count = 3 + Math.floor(rnd() * 2);
    const maps: AffineMap[] = [];
    for (let i = 0; i < count; i++) {
      const v = new Array<number>(VARIATIONS.length).fill(0);
      const first = Math.floor(rnd() * VARIATIONS.length);
      v[first] = u(0.4, 1);
      if (rnd() < 0.6) v[Math.floor(rnd() * VARIATIONS.length)] += u(0.2, 0.6);
      maps.push({ a: u(-1, 1), b: u(-1, 1), c: u(-1, 1), d: u(-1, 1), e: u(-1, 1), f: u(-1, 1), p: u(0.2, 1), v });
    }
    const def: IfsDef = {
      maps,
      dimensionNote: `Fiamma frattale (seme ${seed}): trasformazioni affini seguite da variazioni non lineari; nessun valore teorico.`,
    };
    if (spread(def) > 0.05) return def;
  }
  return { maps: IFS_DEFS['Felce di Barnsley'].maps, dimensionNote: 'Seme senza una fiamma utilizzabile: mostro la felce.' };
}

/** Rough size of the attractor (inter-quantile range); 0 when the orbit degenerates. */
function spread(def: IfsDef): number {
  const n = 20_000;
  const pts = runOrbit(def, n, seeded(1));
  // Orbits that keep flying off would be framed and drawn from restarts, not an attractor.
  if (pts.restarts > n * 0.002) return 0;
  // Points must spread out, not sit on a curve or a dot (pairs counted before sorting).
  const distinct = new Set(Array.from(pts.xs, (x, i) => `${Math.round(x * 200)},${Math.round(pts.ys[i] * 200)}`)).size;
  if (distinct < 2000) return 0;
  const xs = pts.xs.sort((a, b) => a - b);
  const ys = pts.ys.sort((a, b) => a - b);
  const q = (arr: Float64Array, f: number) => arr[Math.floor(f * (arr.length - 1))];
  return Math.max(q(xs, 0.95) - q(xs, 0.05), q(ys, 0.95) - q(ys, 0.05));
}

/** Beyond this a point has flown off: it restarts at random (same rule as `IfsJob`). */
const ESCAPE = 1e8;
const WARM_UP = 20;

/**
 * Plays the game for `count` points after a warm-up. Points that fly off restart at random
 * (warming up again), as in `IfsJob.step`; `restarts` says how often that happened.
 */
function runOrbit(def: IfsDef, count: number, rnd: () => number): { xs: Float64Array; ys: Float64Array; restarts: number } {
  const cdf = cumulative(def);
  const xs = new Float64Array(count);
  const ys = new Float64Array(count);
  let x = rnd() * 2 - 1;
  let y = rnd() * 2 - 1;
  let warm = WARM_UP;
  let restarts = 0;
  let i = 0;
  while (i < count) {
    const f = def.maps[pick(cdf, rnd())];
    let nx = f.a * x + f.b * y + f.e;
    let ny = f.c * x + f.d * y + f.f;
    if (f.v) {
      applyVariations(f.v, nx, ny);
      nx = VX;
      ny = VY;
    }
    x = nx;
    y = ny;
    if (!(Math.abs(x) < ESCAPE && Math.abs(y) < ESCAPE)) {
      x = rnd() * 2 - 1;
      y = rnd() * 2 - 1;
      warm = WARM_UP;
      // A map set that never settles would loop forever.
      if (++restarts > count) break;
      continue;
    }
    if (warm > 0) {
      warm--;
      continue;
    }
    xs[i] = x;
    ys[i] = y;
    i++;
  }
  // Cut short by too many restarts: only the filled part is points of the orbit.
  return { xs: xs.subarray(0, i), ys: ys.subarray(0, i), restarts };
}

function cumulative(def: IfsDef): Float64Array {
  const total = def.maps.reduce((s, f) => s + f.p, 0);
  const cdf = new Float64Array(def.maps.length);
  let acc = 0;
  def.maps.forEach((f, i) => (cdf[i] = acc += f.p / total));
  cdf[cdf.length - 1] = 1;
  return cdf;
}

/** Definition for a preset name (flames: generated from the seed). */
export function ifsDef(name: string, seed: number): IfsDef {
  if (name === FLAME_RANDOM) return makeFlame(seed);
  if (name in FLAME_PRESETS) return makeFlame(FLAME_PRESETS[name]);
  return IFS_DEFS[name] ?? IFS_DEFS[DEFAULT_IFS];
}

/**
 * A definition with the normalisation that fits its attractor into the unit square (centre
 * 0.5, 0.5), like the curves: world = k·(x, y) + (ox, oy). Applied after each step rather than
 * folded into the maps, because flame variations are not affine.
 */
export interface IfsShape {
  key: string;
  maps: AffineMap[];
  /** Cumulative probabilities, for picking a map. */
  cdf: Float64Array;
  k: number;
  ox: number;
  oy: number;
}

const shapes = new Map<string, IfsShape>();

export function ifsShape(name: string, seed: number): IfsShape {
  const key = name === FLAME_RANDOM ? `${name}#${seed}` : name;
  const cached = shapes.get(key);
  if (cached) {
    // Most recently used goes last, so it is evicted last.
    shapes.delete(key);
    shapes.set(key, cached);
    return cached;
  }
  const def = ifsDef(name, seed);
  // Bounding box from a seeded run, so the framing is the same in every session (saved views).
  // Flames have sparse outliers: frame the central 99% instead of the extremes.
  let pts = runOrbit(def, 200_000, seeded(0x9e3779b9));
  // No orbit at all (every point flew off): frame the unit square.
  if (pts.xs.length < 2) pts = { xs: new Float64Array([0, 1]), ys: new Float64Array([0, 1]), restarts: 0 };
  const lo = isFlame(name) ? 0.005 : 0;
  const xs = pts.xs.sort((a, b) => a - b);
  const ys = pts.ys.sort((a, b) => a - b);
  const q = (arr: Float64Array, f: number) => arr[Math.round(f * (arr.length - 1))];
  const [minX, maxX, minY, maxY] = [q(xs, lo), q(xs, 1 - lo), q(ys, lo), q(ys, 1 - lo)];
  const k = 1 / Math.max(maxX - minX, maxY - minY, 1e-9);
  const shape: IfsShape = {
    key,
    maps: def.maps,
    cdf: cumulative(def),
    k,
    ox: 0.5 - ((minX + maxX) / 2) * k,
    oy: 0.5 - ((minY + maxY) / 2) * k,
  };
  shapes.set(key, shape);
  // Every flame seed tried adds a shape: keep only the most recent ones (Map keeps insertion order).
  if (shapes.size > 24) shapes.delete(shapes.keys().next().value!);
  return shape;
}

function pick(cdf: Float64Array, r: number): number {
  let i = 0;
  while (i < cdf.length - 1 && r > cdf[i]) i++;
  return i;
}

/**
 * Without a cap a zoomed-in view (most points land off screen) would run almost forever: the
 * game stops after this many points per wanted on-screen hit, even if the view is still sparse.
 */
const MAX_POINTS_PER_HIT = 40;

/** Progressive chaos game into a density histogram, painted on the 2D canvas. */
export class IfsJob {
  private readonly started = performance.now();
  private finishedAt = 0;
  private pausedAt = 0;
  private pausedTotal = 0;
  /** Chaos-game steps played, and how many of them landed in the view. */
  private next = 0;
  private inView = 0;
  private painted = false;
  /** The first paint waits a little: a near-empty image would flash on every pan/zoom event. */
  private lastPaint = performance.now();
  private paintMs = 0;
  private x = 0;
  private y = 0;
  private t = 0;
  /** On-screen hits wanted (quality × pixels) and the hard cap on steps. */
  readonly target: number;
  readonly cap: number;
  /** Hit counts and summed colour indices (×255) per pixel; shared with recoloured copies. */
  readonly hits: Uint32Array;
  readonly tsum: Uint32Array;
  private maxHits = 0;
  /** Repaint while the game runs (the view); off for exports, painted once at the end. */
  previewPaints = true;

  constructor(
    readonly shape: IfsShape,
    readonly params: Params,
    readonly colorShift: number,
    readonly w: number,
    readonly h: number,
    /** Reuse the histogram of a finished job with the same geometry: only colours changed. */
    from?: IfsJob,
    /** Upper bound on steps (exports). */
    maxPoints = Infinity,
  ) {
    this.target = Math.max(1, Math.round(w * h * params.ifsQuality));
    this.cap = Math.min(this.target * MAX_POINTS_PER_HIT, maxPoints);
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

  private get finished(): boolean {
    return this.inView >= this.target || this.next >= this.cap;
  }

  get done(): boolean {
    return this.finished && this.painted;
  }

  get progress(): number {
    return Math.min(1, Math.max(this.inView / this.target, this.next / this.cap));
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
    if (!this.finished || w !== this.w || h !== this.h) return false;
    const geometry = (q: Params) =>
      JSON.stringify([q.family, q.ifs, isFlame(q.ifs) ? q.flameSeed : 0, q.ifsQuality, q.centerX, q.centerY, q.centerXLo, q.centerYLo, q.scale, q.rotation]);
    return geometry(p) === geometry(this.params);
  }

  /** Plays the chaos game for up to `msBudget` ms, then repaints if due. */
  step(ctx: CanvasRenderingContext2D, msBudget: number): void {
    const t0 = performance.now();
    const { maps, cdf, k: nk, ox: nox, oy: noy } = this.shape;
    const n = maps.length;
    const p = this.params;
    // World (unit square) → pixel, as in curveRenderer.applyView.
    const k = this.h / (2 * p.scale);
    const r = (p.rotation * Math.PI) / 180;
    const cr = Math.cos(r) * k;
    const sr = Math.sin(r) * k;
    const cx = p.centerX + p.centerXLo;
    const cy = p.centerY + p.centerYLo;
    const w = this.w;
    const h = this.h;
    const hits = this.hits;
    const tsum = this.tsum;
    let { x, y, t, maxHits, inView } = this;
    // The first steps after a start converge onto the attractor: not plotted.
    let warm = this.next === 0 ? 30 : 0;
    while (inView < this.target && this.next < this.cap && performance.now() - t0 < msBudget) {
      const end = Math.min(this.cap, this.next + 50_000);
      for (let i = this.next; i < end; i++) {
        const u = Math.random();
        let j = 0;
        while (j < n - 1 && u > cdf[j]) j++;
        const f = maps[j];
        let nx = f.a * x + f.b * y + f.e;
        let ny = f.c * x + f.d * y + f.f;
        if (f.v) {
          applyVariations(f.v, nx, ny);
          nx = VX;
          ny = VY;
        }
        x = nx;
        y = ny;
        // Flames can throw a point to infinity (or NaN): restart it, a few steps of warm-up.
        if (!(Math.abs(x) < ESCAPE && Math.abs(y) < ESCAPE)) {
          x = Math.random() * 2 - 1;
          y = Math.random() * 2 - 1;
          warm = WARM_UP;
          continue;
        }
        t = 0.5 * (t + (n > 1 ? j / (n - 1) : 0));
        if (warm > 0) {
          warm--;
          continue;
        }
        const dx = nk * x + nox - cx;
        const dy = nk * y + noy - cy;
        const px = Math.floor(0.5 * w + cr * dx + sr * dy);
        const py = Math.floor(0.5 * h + sr * dx - cr * dy);
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const idx = py * w + px;
        const v = ++hits[idx];
        tsum[idx] += (t * 255 + 0.5) | 0;
        if (v > maxHits) maxHits = v;
        inView++;
      }
      this.next = end;
    }
    Object.assign(this, { x, y, t, maxHits, inView });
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
    const gamma = p.ifsGamma;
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

/** Points on the attractor in the unit square, for box counting. */
export function samplePoints(shape: IfsShape, count: number): Float32Array {
  const pts = runOrbit({ maps: shape.maps, dimensionNote: '' }, count, Math.random);
  const n = pts.xs.length;
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[2 * i] = shape.k * pts.xs[i] + shape.ox;
    out[2 * i + 1] = shape.k * pts.ys[i] + shape.oy;
  }
  return out;
}

/**
 * Box counting on a point cloud. With a finite sample the finest boxes see isolated points
 * (the count saturates near the sample size), so only levels with several points per
 * occupied box are fitted.
 */
export function boxCountPoints(points: Float32Array): BoxPoint[] {
  const n = points.length / 2;
  const pts: BoxPoint[] = [];
  for (let k = 1; k <= 11; k++) {
    const side = 1 << k;
    const bits = new Uint32Array(Math.ceil((side * side) / 32));
    let count = 0;
    for (let i = 0; i < n; i++) {
      const x = points[2 * i];
      const y = points[2 * i + 1];
      // Flames are framed on their central 99%: outliers would pile up on the border boxes.
      // (`!(… )` also drops NaN.) The far edge of a bounding box (exactly 1) stays in.
      if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) continue;
      const ix = Math.min(side - 1, Math.floor(x * side));
      const iy = Math.min(side - 1, Math.floor(y * side));
      const idx = iy * side + ix;
      const bit = 1 << (idx & 31);
      if (!(bits[idx >>> 5] & bit)) {
        bits[idx >>> 5] |= bit;
        count++;
      }
    }
    if (count > 0) pts.push({ x: k, y: Math.log2(count), fit: k >= 2 && count * 20 <= n });
  }
  return pts;
}
