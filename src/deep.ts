/**
 * Deep zoom support.
 *
 * float32 in the shader cannot tell apart pixels below ~1e-5 of view height. For deeper
 * views we use perturbation theory: one reference orbit Z_n at the view centre is computed
 * here in double-double precision (~32 significant digits), and the shader iterates only the
 * tiny per-pixel difference dz_n (float32 is fine for small numbers, down to ~1e-37).
 * The view centre itself is kept as an unevaluated sum hi + lo of two float64 values.
 */
import { COMPLEX, FRACTAL_TYPES, hybridSequence, type Params } from './params';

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

// --- when deep zoom applies ----------------------------------------------------------

const T = FRACTAL_TYPES;
/** Types iterated by perturbation: polynomial maps, with abs()/conjugate folds. */
const PERTURBABLE: readonly number[] = [T.Mandelbrot, T['Burning Ship'], T.Tricorn, T.Celtic, T.Buffalo, T.Perpendicolare, T['Lambda (logistica)'], T['Ibrido alternato']];
/** Types whose exponent is fixed (the power slider does not apply). */
const FIXED: readonly number[] = [T.Perpendicolare, T['Lambda (logistica)']];
/** Types computed in emulated double precision instead (rational, non-polynomial, or z₋₁ terms). */
const DOUBLE_FLOAT: readonly number[] = [T.Newton, T.Halley, T.Phoenix, T['Magnet I'], T['Magnet II'], T.Gorgo];

const integerPower = (p: Params) => Math.abs(p.power - Math.round(p.power)) < 1e-9 && p.power >= 2 && p.power <= 8;

/** Non-integer powers: perturbation works, with a float64 reference orbit (see stepDD). */
export const isFractionalPower = (p: Params) => !FIXED.includes(p.type) && Math.abs(p.power - Math.round(p.power)) >= 1e-9;

/**
 * Deepest zoom with a fractional power: its reference orbit is float64 (z^p needs log/exp,
 * not available in double-double here), good to about 1e-16 relative, so a pixel at 1e-13
 * is still a few hundred times larger than the reference's error.
 */
export const DEEP_FRAC_MIN_SCALE = 1e-13;

/**
 * Perturbation needs the step to be a polynomial in z of integer degree (abs() and the
 * conjugate are handled per component): z^n + c for n = 2…8 and its folded variants, Lambda,
 * and Hybrid sequences of those.
 */
export function deepCapable(p: Params): boolean {
  return p.family === COMPLEX && PERTURBABLE.includes(p.type);
}

/** Zoom floor of the perturbation path. */
export const deepMinScale = (p: Params) => (isFractionalPower(p) ? DEEP_FRAC_MIN_SCALE : DEEP_MIN_SCALE);

/**
 * Other types go deeper with double-float arithmetic in the shader (two float32 per number,
 * ~44 bits): slower, and limited to DF_MIN_SCALE. Root finding rounds its degree; Gorgo's
 * power must be an integer (non-integer powers would need a double-float log/exp).
 */
export function doubleFloatCapable(p: Params): boolean {
  if (p.family !== COMPLEX || !DOUBLE_FLOAT.includes(p.type)) return false;
  return p.type !== T.Gorgo || integerPower(p);
}

/**
 * Deepest zoom of the double-float path: ~48-bit numbers quantise a centre of size 2–5 to about
 * 1e-14, a pixel at 1e-10 is ~1e-13.
 */
export const DF_MIN_SCALE = 1e-10;
/** Plain float32 is fine down to here; double-float costs 10–30× more, so it starts later. */
export const DF_THRESHOLD = 5e-5;
/**
 * Iteration caps of the double-float path. One fragment runs samples² × iterations with no way
 * for the pacer to split it: tens of thousands of double-float steps (Gorgo: a sin/cos series
 * each) would hold the GPU for seconds and trigger a driver reset.
 */
const DF_MAX_ITER = 20_000;
const DF_MAX_ITER_GORGO = 6_000;

export function isDeep(p: Params): boolean {
  return deepCapable(p) && p.scale < DEEP_THRESHOLD;
}

export function isDoubleFloat(p: Params): boolean {
  return doubleFloatCapable(p) && p.scale < DF_THRESHOLD;
}

/**
 * Iterations actually used. With auto iterations, detail grows with zoom: deep regions
 * (mini-Mandelbrots, long spirals) need orbits far longer than the overview.
 */
export function effectiveIter(p: Params): number {
  if (!p.autoIter || p.family !== COMPLEX) return p.maxIter;
  const decades = Math.max(0, Math.log10(1.3 / p.scale));
  const cap = isDoubleFloat(p) ? (p.type === T.Gorgo ? DF_MAX_ITER_GORGO : DF_MAX_ITER) : 100_000;
  return Math.min(cap, Math.round(p.maxIter * (1 + 0.15 * decades * decades)));
}

// --- reference orbit ---------------------------------------------------------------

type CDD = [DD, DD];
const ZERO: DD = [0, 0];
const ONE: DD = [1, 0];
const neg = (a: DD): DD => [-a[0], -a[1]];
const ddAbs = (a: DD): DD => (a[0] < 0 || (a[0] === 0 && a[1] < 0) ? neg(a) : a);

function cmulDD(a: CDD, b: CDD): CDD {
  return [ddSub(ddMul(a[0], b[0]), ddMul(a[1], b[1])), ddAdd(ddMul(a[0], b[1]), ddMul(a[1], b[0]))];
}

/** z^n by square-and-multiply (n = 8: 3 products instead of 7). */
function cpowDD(z: CDD, n: number): CDD {
  let r: CDD | null = null;
  let b = z;
  for (let e = n; e > 0; e >>= 1) {
    if (e & 1) r = r ? cmulDD(r, b) : b;
    if (e > 1) b = cmulDD(b, b);
  }
  return r ?? [ONE, ZERO];
}

/** One step of type t (must match escapeStep in the shader) in double-double. */
/**
 * Principal z^p for a non-integer p in float64 (same branch as the shader's cpow: argument in
 * (−π, π]); the result goes back into double-double with a zero low part.
 */
function cpowFrac(z: CDD, p: number): CDD {
  const x = z[0][0] + z[0][1];
  const y = z[1][0] + z[1][1];
  const r = Math.hypot(x, y);
  if (r === 0) return [ZERO, ZERO];
  const a = Math.atan2(y, x) * p;
  const m = Math.pow(r, p);
  return [
    [m * Math.cos(a), 0],
    [m * Math.sin(a), 0],
  ];
}

/** One step of type t, power n (non-integer: float64 power, see cpowFrac). */
function stepDD(z: CDD, c: CDD, t: number, n: number): CDD {
  if (t === T['Lambda (logistica)']) return cmulDD(c, cmulDD(z, [ddSub(ONE, z[0]), neg(z[1])]));
  let w = z;
  let deg = n;
  if (t === T['Burning Ship']) w = [ddAbs(z[0]), ddAbs(z[1])];
  else if (t === T.Tricorn) w = [z[0], neg(z[1])];
  else if (t === T.Perpendicolare) {
    w = [ddAbs(z[0]), z[1]];
    deg = 2;
  }
  let q = Number.isInteger(deg) ? cpowDD(w, deg) : cpowFrac(w, deg);
  if (t === T.Celtic) q = [ddAbs(q[0]), q[1]];
  else if (t === T.Buffalo) q = [ddAbs(q[0]), ddAbs(q[1])];
  else if (t === T.Perpendicolare) q = [q[0], neg(q[1])];
  return [ddAdd(q[0], c[0]), ddAdd(q[1], c[1])];
}

/**
 * Orbit from z0 in double-double, as float32 pairs; stops after the first escaped value.
 * `types[(phase + i) % types.length]` is the map used at step i.
 */
function orbit(z0: CDD, c: CDD, maxIter: number, bail2: number, types: number[], phase: number, n: number): Float32Array {
  let z = z0;
  const out = new Float32Array((maxIter + 1) * 2);
  let k = 0;
  for (; k <= maxIter; k++) {
    const x = z[0][0] + z[0][1];
    const y = z[1][0] + z[1][1];
    out[2 * k] = x;
    out[2 * k + 1] = y;
    if (!(x * x + y * y <= bail2)) {
      k++;
      break;
    }
    z = stepDD(z, c, types[(phase + k) % types.length], n);
  }
  return out.subarray(0, Math.min(k, maxIter + 1) * 2);
}

export interface ReferenceOrbits {
  /** All orbits back to back, as float32 (x, y) pairs. */
  data: Float32Array;
  /** Orbit at the view centre: entries [0, len). */
  len: number;
  /**
   * Orbits of the critical point, used when rebasing, one per phase of the Hybrid sequence
   * (crit[k] starts with the map of step k; one entry for other types): entries
   * [start, start + len). Rebasing means dz = z − critical point, so the orbit rebased onto
   * must start there. For the Mandelbrot-like (non-Julia) sets that is the centre orbit itself
   * for phase 0; for Julia the centre orbit starts at the centre, so separate orbits are needed
   * (rebasing onto the centre would make dz ≈ |centre| and merge neighbouring pixels).
   */
  crit: { start: number; len: number }[];
}

const juliaCritCache = new Map<string, Float32Array>();

/** Lambda's bailout is raised in the shader (filled Julia set reaches about 1 + 1/|λ|). */
function bailout2(p: Params, c: CDD): number {
  let bail = p.bailout;
  if (p.type === T['Lambda (logistica)']) bail = Math.max(bail, 2 + 2 / Math.max(Math.hypot(c[0][0], c[1][0]), 1e-3));
  return Math.max(bail * bail, 4);
}

/**
 * Z_0 … Z_M at the view centre (Mandelbrot-like: Z_0 = critical point, c = centre; Julia:
 * Z_0 = centre, c = Julia constant), plus the critical orbits for rebasing. Orbits stop early
 * if they escape. Burning Ship and Buffalo flip the imaginary axis, as the shader does.
 */
export function referenceOrbit(p: Params): ReferenceOrbits {
  const maxIter = effectiveIter(p);
  const flip = p.type === T['Burning Ship'] || p.type === T.Buffalo ? -1 : 1;
  const center: CDD = [
    [p.centerX, p.centerXLo],
    [flip * p.centerY, flip * p.centerYLo],
  ];
  const critical: CDD = p.type === T['Lambda (logistica)'] ? [[0.5, 0], ZERO] : [ZERO, ZERO];
  const types = p.type === T['Ibrido alternato'] ? hybridSequence(p.hybrid) : [p.type];
  // Integer powers are kept exact (multiplications in double-double).
  const n = isFractionalPower(p) ? p.power : Math.round(p.power);
  const c: CDD = p.julia ? [[p.juliaCx, 0], [flip * p.juliaCy, 0]] : center;
  const bail2 = bailout2(p, c);
  const parts: Float32Array[] = [p.julia ? orbit(center, c, maxIter, bail2, types, 0, n) : orbit(critical, c, maxIter, bail2, types, 0, n)];
  const crit: { start: number; len: number }[] = [];
  let offset = parts[0].length / 2;
  // Phases whose rotated sequence is the same (e.g. "MBMB": 0 and 2) share one orbit.
  const byRotation = new Map<string, { start: number; len: number }>();
  for (let k = 0; k < types.length; k++) {
    const rotation = [...types.slice(k), ...types.slice(0, k)].join();
    const same = byRotation.get(rotation);
    if (same) {
      crit.push(same);
      continue;
    }
    let entry: { start: number; len: number };
    if (k === 0 && !p.julia) {
      entry = { start: 0, len: offset };
    } else {
      // Julia's critical orbits do not depend on the view centre: cached across pans.
      const key = p.julia ? [p.type, n, rotation, p.juliaCx, p.juliaCy, maxIter, bail2].join() : '';
      let o = key ? juliaCritCache.get(key) : undefined;
      if (o) juliaCritCache.delete(key);
      else o = orbit(critical, c, maxIter, bail2, types, k, n);
      if (key) {
        juliaCritCache.set(key, o);
        if (juliaCritCache.size > 16) juliaCritCache.delete(juliaCritCache.keys().next().value!);
      }
      entry = { start: offset, len: o.length / 2 };
      parts.push(o);
      offset += o.length / 2;
    }
    byRotation.set(rotation, entry);
    crit.push(entry);
  }
  const data = new Float32Array(offset * 2);
  let at = 0;
  for (const part of parts) {
    data.set(part, at);
    at += part.length;
  }
  return { data, len: parts[0].length / 2, crit };
}
