/**
 * Deep zoom support.
 *
 * float32 in the shader cannot tell apart pixels below ~1e-5 of view height. For deeper
 * views we use perturbation theory: one reference orbit Z_n at the view centre is computed
 * here in double-double precision (~32 significant digits), and the shader iterates only the
 * tiny per-pixel difference dz_n (float32 is fine for small numbers, down to ~1e-37).
 * The view centre itself is kept as an unevaluated sum hi + lo of two float64 values.
 */
import { CURVES, FRACTAL_TYPES, type Params } from './params';

/** Below this scale the plain float32 shader pixelates: switch to perturbation. */
export const DEEP_THRESHOLD = 5e-4;
/** Deepest zoom: double-double centre (~1e-32) and float32 deltas both still have headroom. */
export const DEEP_MIN_SCALE = 1e-28;
/** Width of the reference-orbit texture (orbit index → texel). Must match the shader. */
export const REF_TEX_WIDTH = 2048;

// --- double-double arithmetic (value = hi + lo, |lo| ≤ ulp(hi)/2) ----------------

export type DD = [number, number];

function quickTwoSum(a: number, b: number): DD {
  const s = a + b;
  return [s, b - (s - a)];
}

function twoSum(a: number, b: number): DD {
  const s = a + b;
  const bb = s - a;
  return [s, a - (s - bb) + (b - bb)];
}

const SPLITTER = 134217729; // 2^27 + 1
function twoProd(a: number, b: number): DD {
  const p = a * b;
  let t = SPLITTER * a;
  const ah = t - (t - a);
  const al = a - ah;
  t = SPLITTER * b;
  const bh = t - (t - b);
  const bl = b - bh;
  return [p, ah * bh - p + ah * bl + al * bh + al * bl];
}

export function ddAdd(a: DD, b: DD): DD {
  const [s, e] = twoSum(a[0], b[0]);
  return quickTwoSum(s, e + a[1] + b[1]);
}

export function ddSub(a: DD, b: DD): DD {
  return ddAdd(a, [-b[0], -b[1]]);
}

export function ddMul(a: DD, b: DD): DD {
  const [p, e] = twoProd(a[0], b[0]);
  return quickTwoSum(p, e + a[0] * b[1] + a[1] * b[0]);
}

/** Adds a small float64 offset to the view centre without losing it to rounding. */
export function moveCenter(p: Params, dx: number, dy: number): void {
  [p.centerX, p.centerXLo] = ddAdd([p.centerX, p.centerXLo], [dx, 0]);
  [p.centerY, p.centerYLo] = ddAdd([p.centerY, p.centerYLo], [dy, 0]);
}

/** Centre difference a − b, exact enough for reprojection at any zoom. */
export function centerDelta(a: Params, b: Params): [number, number] {
  return [a.centerX - b.centerX + (a.centerXLo - b.centerXLo), a.centerY - b.centerY + (a.centerYLo - b.centerYLo)];
}

// --- when perturbation applies ------------------------------------------------------

/** Perturbation is implemented for z² + c (Mandelbrot and its Julia sets). */
export function deepCapable(p: Params): boolean {
  return p.family !== CURVES && p.type === FRACTAL_TYPES.Mandelbrot && p.power === 2;
}

export function isDeep(p: Params): boolean {
  return deepCapable(p) && p.scale < DEEP_THRESHOLD;
}

/**
 * Iterations actually used. With auto iterations, detail grows with zoom: deep regions
 * (mini-Mandelbrots, long spirals) need orbits far longer than the overview.
 */
export function effectiveIter(p: Params): number {
  if (!p.autoIter || p.family === CURVES) return p.maxIter;
  const decades = Math.max(0, Math.log10(1.3 / p.scale));
  return Math.min(100_000, Math.round(p.maxIter * (1 + 0.15 * decades * decades)));
}

// --- reference orbit ---------------------------------------------------------------

/** Orbit of z → z² + c from z0 in double-double, as float32 pairs; stops after the first escaped value. */
function orbit(z0: [DD, DD], c: [DD, DD], maxIter: number, bail2: number): Float32Array {
  let [zx, zy] = z0;
  const [cx, cy] = c;
  const out = new Float32Array((maxIter + 1) * 2);
  let n = 0;
  for (; n <= maxIter; n++) {
    const x = zx[0] + zx[1];
    const y = zy[0] + zy[1];
    out[2 * n] = x;
    out[2 * n + 1] = y;
    if (x * x + y * y > bail2) {
      n++;
      break;
    }
    const x2 = ddMul(zx, zx);
    const y2 = ddMul(zy, zy);
    const xy = ddMul(zx, zy);
    zx = ddAdd(ddSub(x2, y2), cx);
    zy = ddAdd([xy[0] * 2, xy[1] * 2], cy);
  }
  return out.subarray(0, Math.min(n, maxIter + 1) * 2);
}

export interface ReferenceOrbits {
  /** Both orbits back to back, as float32 (x, y) pairs. */
  data: Float32Array;
  /** Orbit at the view centre: entries [0, len). */
  len: number;
  /**
   * Orbit of the critical point 0, used when rebasing: entries [critStart, critStart + critLen).
   * Rebasing means dz = z, so the orbit rebased onto must start at 0. For Mandelbrot that is the
   * centre orbit itself (critStart 0); for Julia the centre orbit starts at the centre, so a
   * second orbit from 0 is needed (rebasing onto the centre would make dz ≈ |centre| and merge
   * neighbouring pixels).
   */
  critStart: number;
  critLen: number;
}

/**
 * Z_0 … Z_M at the view centre (Mandelbrot: Z_0 = 0, c = centre; Julia: Z_0 = centre,
 * c = Julia constant), plus the critical orbit for Julia. Orbits stop early if they escape.
 */
export function referenceOrbit(p: Params): ReferenceOrbits {
  const maxIter = effectiveIter(p);
  const bail2 = Math.max(p.bailout * p.bailout, 4);
  const center: [DD, DD] = [
    [p.centerX, p.centerXLo],
    [p.centerY, p.centerYLo],
  ];
  const zero: [DD, DD] = [
    [0, 0],
    [0, 0],
  ];
  if (!p.julia) {
    const data = orbit(zero, center, maxIter, bail2);
    return { data, len: data.length / 2, critStart: 0, critLen: data.length / 2 };
  }
  const jc: [DD, DD] = [
    [p.juliaCx, 0],
    [p.juliaCy, 0],
  ];
  const main = orbit(center, jc, maxIter, bail2);
  const crit = orbit(zero, jc, maxIter, bail2);
  const data = new Float32Array(main.length + crit.length);
  data.set(main);
  data.set(crit, main.length);
  return { data, len: main.length / 2, critStart: main.length / 2, critLen: crit.length / 2 };
}
