/**
 * Strange attractors: one point iterated by a 2D map (Clifford, De Jong, Hénon…) or moved along
 * a 3D flow (Lorenz, Rössler…, integrated with RK4 and projected), plotted as a density image
 * (see DensityJob). The colour index is the speed of the point: fast stretches and slow folds
 * get different colours.
 */
import { DensityJob } from './density';
import type { Params } from './params';

export interface AttractorDef {
  /** Labels of the parameters a, b, c, d that apply (the others are hidden). */
  labels: string[];
  defaults: [number, number, number, number];
  /** Slider range of the parameters. */
  range: [number, number];
  /** State size: 2 for maps, 3 for flows. */
  dims: 2 | 3;
  start: number[];
  /** One step in place on s (maps: one iteration; flows: one RK4 step of `dt`). */
  step: (s: Float64Array, a: number, b: number, c: number, d: number) => void;
  /** Plane the figure is drawn in: indices of the state components (flows: a projection). */
  axes: [number, number];
  /** Box-counting reference value, when known. */
  dimension?: number;
  note: string;
  /** "Attrattore casuale" draws parameters in this range (maps with free parameters only). */
  randomRange?: number;
}

function rk4(s: Float64Array, dt: number, f: (x: number, y: number, z: number, out: Float64Array) => void): void {
  const k = RK;
  const [x, y, z] = [s[0], s[1], s[2]];
  f(x, y, z, k[0]);
  f(x + 0.5 * dt * k[0][0], y + 0.5 * dt * k[0][1], z + 0.5 * dt * k[0][2], k[1]);
  f(x + 0.5 * dt * k[1][0], y + 0.5 * dt * k[1][1], z + 0.5 * dt * k[1][2], k[2]);
  f(x + dt * k[2][0], y + dt * k[2][1], z + dt * k[2][2], k[3]);
  for (let i = 0; i < 3; i++) s[i] += (dt / 6) * (k[0][i] + 2 * k[1][i] + 2 * k[2][i] + k[3][i]);
}
const RK = [new Float64Array(3), new Float64Array(3), new Float64Array(3), new Float64Array(3)];

const FLOW_NOTE = 'Flusso in 3D proiettato su un piano: la proiezione di un insieme di dimensione > 2 riempie aree, quindi il box-counting dà circa 2.';

export const ATTRACTORS: Record<string, AttractorDef> = {
  Clifford: {
    labels: ['a', 'b', 'c', 'd'],
    defaults: [-1.4, 1.6, 1.0, 0.7],
    range: [-3, 3],
    dims: 2,
    start: [0.1, 0.1],
    step: (s, a, b, c, d) => {
      const x = s[0];
      s[0] = Math.sin(a * s[1]) + c * Math.cos(a * x);
      s[1] = Math.sin(b * x) + d * Math.cos(b * s[1]);
    },
    axes: [0, 1],
    note: 'x′ = sin(a·y) + c·cos(a·x), y′ = sin(b·x) + d·cos(b·y). Nessun valore teorico.',
    randomRange: 2.5,
  },
  'De Jong': {
    labels: ['a', 'b', 'c', 'd'],
    defaults: [1.4, -2.3, 2.4, -2.1],
    range: [-3, 3],
    dims: 2,
    start: [0.1, 0.1],
    step: (s, a, b, c, d) => {
      const x = s[0];
      s[0] = Math.sin(a * s[1]) - Math.cos(b * x);
      s[1] = Math.sin(c * x) - Math.cos(d * s[1]);
    },
    axes: [0, 1],
    note: 'x′ = sin(a·y) − cos(b·x), y′ = sin(c·x) − cos(d·y). Nessun valore teorico.',
    randomRange: 3,
  },
  Svensson: {
    labels: ['a', 'b', 'c', 'd'],
    defaults: [1.4, 1.56, 1.4, -6.56],
    range: [-7, 7],
    dims: 2,
    start: [0.1, 0.1],
    step: (s, a, b, c, d) => {
      const x = s[0];
      s[0] = d * Math.sin(a * x) - Math.sin(b * s[1]);
      s[1] = c * Math.cos(a * x) + Math.cos(b * s[1]);
    },
    axes: [0, 1],
    note: 'x′ = d·sin(a·x) − sin(b·y), y′ = c·cos(a·x) + cos(b·y). Nessun valore teorico.',
  },
  Bedhead: {
    labels: ['a', 'b'],
    defaults: [-0.81, -0.92, 0, 0],
    range: [-1, 1],
    dims: 2,
    start: [1, 1],
    step: (s, a, b) => {
      const x = s[0];
      const y = s[1];
      s[0] = Math.sin((x * y) / b) * y + Math.cos(a * x - y);
      s[1] = x + Math.sin(y) / b;
    },
    axes: [0, 1],
    note: 'x′ = sin(x·y/b)·y + cos(a·x − y), y′ = x + sin(y)/b. Nessun valore teorico.',
  },
  Tinkerbell: {
    labels: ['a', 'b', 'c', 'd'],
    defaults: [0.9, -0.6013, 2.0, 0.5],
    range: [-3, 3],
    dims: 2,
    start: [-0.72, -0.64],
    step: (s, a, b, c, d) => {
      const x = s[0];
      const y = s[1];
      s[0] = x * x - y * y + a * x + b * y;
      s[1] = 2 * x * y + c * x + d * y;
    },
    axes: [0, 1],
    note: 'x′ = x² − y² + a·x + b·y, y′ = 2xy + c·x + d·y. Nessun valore teorico.',
  },
  Hénon: {
    labels: ['a', 'b'],
    defaults: [1.4, 0.3, 0, 0],
    range: [-2, 2],
    dims: 2,
    start: [0.1, 0.1],
    step: (s, a, b) => {
      const x = s[0];
      s[0] = 1 - a * x * x + s[1];
      s[1] = b * x;
    },
    axes: [0, 1],
    dimension: 1.261,
    note: 'x′ = 1 − a·x² + y, y′ = b·x. Con a = 1,4 e b = 0,3 la dimensione misurata in letteratura è circa 1,26.',
  },
  Ikeda: {
    labels: ['u'],
    // At 0.918 (often quoted) orbits from these starts fall onto a fixed point: 0.9 is chaotic.
    defaults: [0.9, 0, 0, 0],
    range: [0.3, 1],
    dims: 2,
    start: [0, 0],
    step: (s, u) => {
      const x = s[0];
      const y = s[1];
      const t = 0.4 - 6 / (1 + x * x + y * y);
      const ct = Math.cos(t);
      const st = Math.sin(t);
      s[0] = 1 + u * (x * ct - y * st);
      s[1] = u * (x * st + y * ct);
    },
    axes: [0, 1],
    note: 'Modello di un laser in una cavità ottica: z′ = 1 + u·z·e^{i(0,4 − 6/(1+|z|²))}. Nessun valore teorico.',
  },
  'Gumowski–Mira': {
    labels: ['μ', 'α', 'σ'],
    defaults: [-0.496, 0.008, 0.05, 0],
    range: [-1, 1],
    dims: 2,
    start: [0.1, 0.1],
    step: (s, mu, alpha, sigma) => {
      const g = (x: number) => mu * x + (2 * (1 - mu) * x * x) / (1 + x * x);
      const x = s[0];
      const nx = s[1] + alpha * (1 - sigma * s[1] * s[1]) * s[1] + g(x);
      s[1] = -x + g(nx);
      s[0] = nx;
    },
    axes: [0, 1],
    note: 'Mappa del CERN per le orbite delle particelle: le forme cambiano molto con μ. Nessun valore teorico.',
  },
  Lorenz: {
    labels: ['σ', 'ρ', 'β'],
    defaults: [10, 28, 8 / 3, 0],
    range: [0, 50],
    dims: 3,
    start: [0.1, 0, 20],
    step: (s, sigma, rho, beta) =>
      rk4(s, 0.004, (x, y, z, o) => {
        o[0] = sigma * (y - x);
        o[1] = x * (rho - z) - y;
        o[2] = x * y - beta * z;
      }),
    axes: [0, 2],
    note: `${FLOW_NOTE} Il valore noto (circa 2,06) riguarda l’attrattore in 3D.`,
  },
  Rössler: {
    labels: ['a', 'b', 'c'],
    defaults: [0.2, 0.2, 5.7, 0],
    range: [0, 15],
    dims: 3,
    start: [1, 1, 0],
    step: (s, a, b, c) =>
      rk4(s, 0.02, (x, y, z, o) => {
        o[0] = -y - z;
        o[1] = x + a * y;
        o[2] = b + z * (x - c);
      }),
    axes: [0, 1],
    note: FLOW_NOTE,
  },
  Thomas: {
    labels: ['b'],
    defaults: [0.208186, 0, 0, 0],
    range: [0.05, 0.35],
    dims: 3,
    start: [0.1, 0, 0],
    step: (s, b) =>
      rk4(s, 0.05, (x, y, z, o) => {
        o[0] = Math.sin(y) - b * x;
        o[1] = Math.sin(z) - b * y;
        o[2] = Math.sin(x) - b * z;
      }),
    axes: [0, 1],
    note: FLOW_NOTE,
  },
  Aizawa: {
    labels: ['a', 'b', 'c', 'd'],
    defaults: [0.95, 0.7, 0.6, 3.5],
    range: [0, 5],
    dims: 3,
    start: [0.1, 0, 0],
    step: (s, a, b, c, d) =>
      rk4(s, 0.01, (x, y, z, o) => {
        o[0] = (z - b) * x - d * y;
        o[1] = d * x + (z - b) * y;
        o[2] = c + a * z - (z * z * z) / 3 - (x * x + y * y) * (1 + 0.25 * z) + 0.1 * z * x * x * x;
      }),
    axes: [0, 2],
    note: FLOW_NOTE,
  },
  Halvorsen: {
    labels: ['a'],
    defaults: [1.4, 0, 0, 0],
    range: [1, 3],
    dims: 3,
    start: [-1.48, -1.51, 2.04],
    step: (s, a) =>
      rk4(s, 0.005, (x, y, z, o) => {
        o[0] = -a * x - 4 * y - 4 * z - y * y;
        o[1] = -a * y - 4 * z - 4 * x - z * z;
        o[2] = -a * z - 4 * x - 4 * y - x * x;
      }),
    axes: [0, 1],
    note: FLOW_NOTE,
  },
};

export const DEFAULT_ATTRACTOR = 'Clifford';

/** Beyond this the point has flown off (unbounded parameters): it restarts near the start. */
const ESCAPE = 1e6;

/** The attractor's parameters as a 4-tuple. */
export const attrParams = (p: Params): [number, number, number, number] => [p.attrA, p.attrB, p.attrC, p.attrD];

export interface AttractorShape {
  def: AttractorDef;
  key: string;
  /** Normalisation into the unit square: world = k·(u, v) + (ox, oy). */
  k: number;
  ox: number;
  oy: number;
  /** Median step length in world units: the speed colour is centred on it. */
  medianStep: number;
  /** False when the orbit flies off or collapses: nothing worth drawing. */
  ok: boolean;
}

/** Seeded generator (mulberry32), so a framing does not change between sessions. */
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
 * Orbit points (in the drawing plane) after a warm-up; restarts near the start when the point
 * flies off. `restarts` counts those.
 */
function run(def: AttractorDef, prm: number[], count: number, rnd: () => number): { u: Float64Array; v: Float64Array; restarts: number } {
  const s = new Float64Array(3);
  const reset = () =>
    def.start.forEach((x, i) => {
      s[i] = x + (rnd() - 0.5) * 1e-3;
    });
  reset();
  const [a, b, c, d] = prm;
  const [ia, ib] = def.axes;
  const u = new Float64Array(count);
  const v = new Float64Array(count);
  let restarts = 0;
  let warm = 1000;
  let i = 0;
  while (i < count) {
    def.step(s, a, b, c, d);
    if (!(Math.abs(s[0]) < ESCAPE && Math.abs(s[1]) < ESCAPE && Math.abs(s[2]) < ESCAPE)) {
      reset();
      warm = 1000;
      if (++restarts > 20) break;
      continue;
    }
    if (warm > 0) {
      warm--;
      continue;
    }
    u[i] = s[ia];
    v[i] = s[ib];
    i++;
  }
  return { u: u.subarray(0, i), v: v.subarray(0, i), restarts };
}

const shapes = new Map<string, AttractorShape>();

/** Normalisation of the attractor for these parameters (cached; most recent 16 kept). */
export function attractorShape(name: string, prm: number[]): AttractorShape {
  const def = ATTRACTORS[name] ?? ATTRACTORS[DEFAULT_ATTRACTOR];
  const key = `${name}|${prm.join()}`;
  const cached = shapes.get(key);
  if (cached) {
    shapes.delete(key);
    shapes.set(key, cached);
    return cached;
  }
  const pts = run(def, prm, 30_000, seeded(0x2545f491));
  const n = pts.u.length;
  let shape: AttractorShape;
  if (n < 1000) {
    shape = { def, key, k: 1, ox: 0, oy: 0, medianStep: 0.01, ok: false };
  } else {
    // Frame the central 99.9% plus a margin: a few points far out would shrink the figure.
    const q = (arr: Float64Array, f: number) => arr[Math.round(f * (arr.length - 1))];
    const us = Float64Array.from(pts.u).sort();
    const vs = Float64Array.from(pts.v).sort();
    const [u0, u1, v0, v1] = [q(us, 0.0005), q(us, 0.9995), q(vs, 0.0005), q(vs, 0.9995)];
    const k = 1 / (1.04 * Math.max(u1 - u0, v1 - v0, 1e-12));
    const steps = new Float64Array(n - 1);
    for (let i = 1; i < n; i++) steps[i - 1] = Math.hypot(pts.u[i] - pts.u[i - 1], pts.v[i] - pts.v[i - 1]) * k;
    steps.sort();
    // A fixed point or a short cycle: almost all points in a handful of cells.
    const cells = new Set<number>();
    for (let i = 0; i < n; i += 7) cells.add(Math.floor((pts.u[i] - u0) * k * 100) * 1000 + Math.floor((pts.v[i] - v0) * k * 100));
    shape = {
      def,
      key,
      k,
      ox: 0.5 - ((u0 + u1) / 2) * k,
      oy: 0.5 - ((v0 + v1) / 2) * k,
      medianStep: Math.max(q(steps, 0.5), 1e-9),
      ok: cells.size > 200 && u1 - u0 > 0 && v1 - v0 > 0,
    };
  }
  shapes.set(key, shape);
  if (shapes.size > 16) shapes.delete(shapes.keys().next().value!);
  return shape;
}

/**
 * Random parameters that give a real attractor (not a fixed point, a cycle or an escape),
 * for the maps with free parameters. Null when the attractor has no random range.
 */
export function randomAttractor(name: string): number[] | null {
  const def = ATTRACTORS[name];
  if (!def?.randomRange) return null;
  for (let attempt = 0; attempt < 200; attempt++) {
    const r = def.randomRange;
    const prm = def.defaults.map((_, i) => (i < def.labels.length ? Math.round((Math.random() * 2 - 1) * r * 1000) / 1000 : 0));
    if (attractorShape(name, prm).ok) return prm;
  }
  return null;
}

/** Points in the unit square, for box counting. */
export function attractorPoints(name: string, prm: number[], count: number): Float32Array {
  const shape = attractorShape(name, prm);
  const pts = run(shape.def, prm, count, Math.random);
  const out = new Float32Array(pts.u.length * 2);
  for (let i = 0; i < pts.u.length; i++) {
    out[2 * i] = shape.k * pts.u[i] + shape.ox;
    out[2 * i + 1] = shape.k * pts.v[i] + shape.oy;
  }
  return out;
}

/** Iterates the attractor into the density histogram; a step is one iteration. */
export class AttractorJob extends DensityJob {
  private readonly s = new Float64Array(3);
  private warm = 1000;

  constructor(
    readonly shape: AttractorShape,
    params: Params,
    colorShift: number,
    w: number,
    h: number,
    from?: DensityJob,
    maxPoints = Infinity,
  ) {
    super(params, colorShift, w, h, from, shape.ok ? maxPoints : 0);
    this.reset();
  }

  private reset(): void {
    this.shape.def.start.forEach((x, i) => {
      this.s[i] = x + (Math.random() - 0.5) * 1e-3;
    });
    this.warm = 1000;
  }

  protected quality(p: Params): number {
    return p.orbitQuality;
  }

  protected gamma(p: Params): number {
    return p.orbitGamma;
  }

  geometry(q: Params): string {
    return JSON.stringify([q.attractor, attrParams(q)]);
  }

  protected play(deadline: number): void {
    const { def, k, ox, oy, medianStep } = this.shape;
    const [a, b, c, d] = attrParams(this.params);
    const [ia, ib] = def.axes;
    const s = this.s;
    let pu = s[ia];
    let pv = s[ib];
    while (!this.finished && performance.now() < deadline) {
      const end = Math.min(this.cap, this.next + 20_000);
      for (let i = this.next; i < end; i++) {
        def.step(s, a, b, c, d);
        if (!(Math.abs(s[0]) < ESCAPE && Math.abs(s[1]) < ESCAPE && Math.abs(s[2]) < ESCAPE)) {
          this.reset();
          continue;
        }
        const u = s[ia];
        const v = s[ib];
        // Speed in world units, mapped so the median step gets the middle colour.
        const sp = Math.hypot(u - pu, v - pv) * k;
        pu = u;
        pv = v;
        if (this.warm > 0) {
          this.warm--;
          continue;
        }
        this.plot(k * u + ox, k * v + oy, sp / (sp + medianStep));
      }
      this.next = end;
    }
  }
}
