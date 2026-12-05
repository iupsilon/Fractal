/**
 * Deep zoom support.
 *
 * float32 in the shader cannot tell apart pixels below ~1e-5 of view height. For deeper
 * views we use perturbation theory: one reference orbit Z_n at the view centre is computed
 * here in double-double precision (~32 significant digits), and the shader iterates only the
 * tiny per-pixel difference dz_n (float32 is fine for small numbers, down to ~1e-37).
 * The view centre itself is kept as an unevaluated sum hi + lo of two float64 values.
 */
import { bitLength, bitsForDigits, decimals, fromDecimal, fromDouble, pow2, scale2, toDecimal, toDouble } from './fixed';
import { COMPLEX, FRACTAL_TYPES, hybridSequence, type Params } from './params';

/** Below this scale the plain float32 shader pixelates: switch to perturbation. */
export const DEEP_THRESHOLD = 5e-4;
/**
 * Deepest zoom: the scale is a double. Below EXT_SCALE the centre and the reference orbits are
 * BigInt fixed point (fixed.ts) and the shader keeps the deltas as floatexp (mantissa + exponent).
 */
export const DEEP_MIN_SCALE = 1e-300;
/** Below this, double-double (~1e-32) and float32 deltas (~1e-38) run out of headroom. */
export const EXT_SCALE = 1e-24;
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

// --- view centre ---------------------------------------------------------------------

/** Fractional bits of fixed point that resolve a view of this scale (pixel ~ scale / 1000). */
export const bitsFor = (scale: number) => Math.max(128, Math.ceil(-Math.log2(scale)) + 64);

/** Decimal string → its double-double rounding (memoised: called for every draw). */
const ddMemo = new Map<string, DD>();
function ddOfDecimal(s: string): DD {
  let dd = ddMemo.get(s);
  if (!dd) {
    const bits = bitsForDigits(decimals(s));
    const n = fromDecimal(s, bits);
    const hi = toDouble(n, bits);
    dd = [hi, toDouble(n - fromDouble(hi, bits), bits)];
    ddMemo.set(s, dd);
    if (ddMemo.size > 64) ddMemo.delete(ddMemo.keys().next().value!);
  }
  return dd;
}

/** True when the exact centre strings are in use: the double-double centre is still their rounding. */
export function bigCenter(p: Params): boolean {
  if (!p.centerXBig || !p.centerYBig) return false;
  const [xh, xl] = ddOfDecimal(p.centerXBig);
  const [yh, yl] = ddOfDecimal(p.centerYBig);
  return xh === p.centerX && xl === p.centerXLo && yh === p.centerY && yl === p.centerYLo;
}

/** View centre as fixed point with `bits` fractional bits. */
export function centerFixed(p: Params, bits: number): [bigint, bigint] {
  if (bigCenter(p)) return [fromDecimal(p.centerXBig, bits), fromDecimal(p.centerYBig, bits)];
  return [fromDouble(p.centerX, bits) + fromDouble(p.centerXLo, bits), fromDouble(p.centerY, bits) + fromDouble(p.centerYLo, bits)];
}

function setCenterFixed(p: Params, x: bigint, y: bigint, bits: number): void {
  setCenterDecimal(p, toDecimal(x, bits), toDecimal(y, bits));
}

/** Sets the exact centre from decimal strings (and its double-double rounding). */
export function setCenterDecimal(p: Params, x: string, y: string): void {
  p.centerXBig = x;
  p.centerYBig = y;
  [p.centerX, p.centerXLo] = ddOfDecimal(x);
  [p.centerY, p.centerYLo] = ddOfDecimal(y);
}

/**
 * Adds a small float64 offset to the view centre without losing it to rounding: in
 * double-double, or exactly (fixed point, kept as decimal strings) below EXT_SCALE.
 */
export function moveCenter(p: Params, dx: number, dy: number): void {
  if (p.scale < EXT_SCALE || bigCenter(p)) {
    const bits = bitsFor(p.scale) + 16;
    const [x, y] = centerFixed(p, bits);
    setCenterFixed(p, x + fromDouble(dx, bits), y + fromDouble(dy, bits), bits);
    return;
  }
  [p.centerX, p.centerXLo] = ddAdd([p.centerX, p.centerXLo], [dx, 0]);
  [p.centerY, p.centerYLo] = ddAdd([p.centerY, p.centerYLo], [dy, 0]);
}

/** Centre difference a − b, exact enough for reprojection at any zoom. */
export function centerDelta(a: Params, b: Params): [number, number] {
  if (bigCenter(a) || bigCenter(b)) {
    const bits = bitsFor(Math.min(a.scale, b.scale)) + 16;
    const [ax, ay] = centerFixed(a, bits);
    const [bx, by] = centerFixed(b, bits);
    return [toDouble(ax - bx, bits), toDouble(ay - by, bits)];
  }
  return [a.centerX - b.centerX + (a.centerXLo - b.centerXLo), a.centerY - b.centerY + (a.centerYLo - b.centerYLo)];
}

/** Centre as text with `digits` decimals (exact digits beyond double precision when kept). */
export function centerText(p: Params, digits: number): [string, string] {
  if (digits > 15) {
    const bits = Math.max(bitsForDigits(digits), 128);
    const [x, y] = centerFixed(p, bits);
    return [toDecimal(x, bits, digits), toDecimal(y, bits, digits)];
  }
  return [(p.centerX + p.centerXLo).toFixed(digits), (p.centerY + p.centerYLo).toFixed(digits)];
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
 * Deepest zoom with a fractional power: below FRAC_DD_SCALE its reference orbit takes z^p in
 * double-double (cpowFrac: exp, log, sin, cos, atan2 to about 1e-31 relative) from a
 * double-double centre, and pixels keep float32 offsets (no floatexp path for z^p).
 */
export const DEEP_FRAC_MIN_SCALE = 1e-28;

/**
 * Perturbation needs the step to be a polynomial in z of integer degree (abs() and the
 * conjugate are handled per component): z^n + c for n = 2…8 and its folded variants, Lambda,
 * and Hybrid sequences of those.
 */
export function deepCapable(p: Params): boolean {
  return p.family === COMPLEX && PERTURBABLE.includes(p.type);
}

/**
 * Non-integer power with a map commuting with conjugation (Julia: real c too). When its
 * reference orbit lies on the real axis the shader computes pixels below the axis at their
 * mirror image (u_mirror): otherwise they would cross the branch cut away from the reference
 * and lose their precision.
 */
export function mirrorable(p: Params): boolean {
  const symmetric = p.type === T.Mandelbrot || p.type === T.Tricorn || p.type === T.Celtic;
  return symmetric && isFractionalPower(p) && (!p.julia || p.juliaCy === 0);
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

/** Iteration cap (the shader's MAX_ITER_CAP). */
export const MAX_ITER = 100_000;

export function isDeep(p: Params): boolean {
  return deepCapable(p) && p.scale < DEEP_THRESHOLD;
}

/** Beyond double-double: BigInt reference orbits, floatexp deltas (integer powers only). */
export function isExt(p: Params): boolean {
  return isDeep(p) && p.scale < EXT_SCALE && !isFractionalPower(p);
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
  const cap = isDoubleFloat(p) ? (p.type === T.Gorgo ? DF_MAX_ITER_GORGO : DF_MAX_ITER) : MAX_ITER;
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

// --- double-double elementary functions (for non-integer powers) --------------------

const LN2: DD = [0.6931471805599453, 2.3190468138462996e-17];
const PI_2: DD = [1.5707963267948966, 6.123233995736766e-17];

/** a · s for s a power of two (exact). */
const ddScale = (a: DD, s: number): DD => [a[0] * s, a[1] * s];

function ddDiv(a: DD, b: DD): DD {
  const q = a[0] / b[0];
  const r = ddSub(a, ddMul(b, [q, 0]));
  return ddAdd([q, 0], [r[0] / b[0], 0]);
}

/** e^x: x = k ln2 + r, e^r from the series of r / 2^10 squared ten times. */
function ddExp(x: DD): DD {
  const k = Math.round(x[0] / LN2[0]);
  const r = ddScale(ddSub(x, ddMul(LN2, [k, 0])), 2 ** -10);
  // |r| < 3.4e-4: terms to r^9/9! are below 1e-33.
  let term: DD = ONE;
  let sum: DD = ZERO;
  for (let i = 1; i <= 10; i++) {
    term = ddDiv(ddMul(term, r), [i, 0]);
    sum = ddAdd(sum, term);
  }
  // e^r − 1 squared as (1 + s)² − 1 = s (2 + s): no cancellation for tiny r.
  for (let i = 0; i < 10; i++) sum = ddMul(sum, ddAdd(sum, [2, 0]));
  return ddScale(ddAdd(sum, ONE), 2 ** k);
}

/** ln a (a > 0): one Newton step from the float64 value doubles its digits. */
function ddLog(a: DD): DD {
  const x0: DD = [Math.log(a[0]), 0];
  return ddSub(ddAdd(x0, ddMul(a, ddExp(neg(x0)))), ONE);
}

/** sin and cos of x by Taylor series after reduction by π/2. */
function ddSinCos(x: DD): [DD, DD] {
  const k = Math.round(x[0] / PI_2[0]);
  const r = ddSub(x, ddMul(PI_2, [k, 0]));
  const r2 = ddMul(r, r);
  // |r| ≤ π/4: 2·13 terms reach 1e-33.
  let s: DD = r;
  let c: DD = ONE;
  let ts: DD = r;
  let tc: DD = ONE;
  for (let i = 1; i <= 13; i++) {
    ts = neg(ddDiv(ddMul(ts, r2), [2 * i * (2 * i + 1), 0]));
    tc = neg(ddDiv(ddMul(tc, r2), [(2 * i - 1) * (2 * i), 0]));
    s = ddAdd(s, ts);
    c = ddAdd(c, tc);
  }
  switch (((k % 4) + 4) % 4) {
    case 0:
      return [s, c];
    case 1:
      return [c, neg(s)];
    case 2:
      return [neg(s), neg(c)];
    default:
      return [neg(c), s];
  }
}

/** arg(x + iy) in (−π, π]: Newton step on the float64 atan2 (tan(θ − θ0) ≈ θ − θ0). */
function ddAtan2(y: DD, x: DD): DD {
  const t0: DD = [Math.atan2(y[0], x[0]), 0];
  const [s, c] = ddSinCos(t0);
  // (y cos θ0 − x sin θ0) / (x cos θ0 + y sin θ0) = tan(θ − θ0).
  const d = ddDiv(ddSub(ddMul(y, c), ddMul(x, s)), ddAdd(ddMul(x, c), ddMul(y, s)));
  return ddAdd(t0, d);
}

/** The same in float64 (about 1e-16 relative: enough above FRAC_DD_SCALE, and 100× faster). */
function cpowFrac64(z: CDD, p: number): CDD {
  const x = z[0][0] + z[0][1];
  const y = z[1][0] + z[1][1] || 0;
  const r = Math.hypot(x, y);
  if (r === 0) return [ZERO, ZERO];
  const a = Math.atan2(y, x) * p;
  const m = Math.pow(r, p);
  return [
    [m * Math.cos(a), 0],
    [m * Math.sin(a), 0],
  ];
}

/** Below this scale the reference orbit of a non-integer power uses cpowFrac (double-double). */
const FRAC_DD_SCALE = 1e-12;

/** Whether this view needs reference orbits with the double-double power. */
export const needsDDPower = (p: Params) => isFractionalPower(p) && p.scale < FRAC_DD_SCALE;

/**
 * Principal z^p for a non-integer p in double-double (same branch as the shader's cpow:
 * argument in (−π, π], +π on the negative real axis).
 */
function cpowFrac(z: CDD, p: number): CDD {
  let [x, y] = z;
  // −0 → +0: atan2(−0, x < 0) is −π, the shader's argP takes +π for a zero imaginary part.
  if (y[0] === 0) y = ZERO;
  if (x[0] === 0 && y[0] === 0) return [ZERO, ZERO];
  const lr = ddMul(ddLog(ddAdd(ddMul(x, x), ddMul(y, y))), [0.5 * p, 0]);
  const m = ddExp(lr);
  const [s, c] = ddSinCos(ddMul(ddAtan2(y, x), [p, 0]));
  return [ddMul(m, c), ddMul(m, s)];
}

/** One step of type t (must match escapeStep in the shader) in double-double, power n. */
function stepDD(z: CDD, c: CDD, t: number, n: number, powFrac = cpowFrac): CDD {
  if (t === T['Lambda (logistica)']) return cmulDD(c, cmulDD(z, [ddSub(ONE, z[0]), neg(z[1])]));
  let w = z;
  let deg = n;
  if (t === T['Burning Ship']) w = [ddAbs(z[0]), ddAbs(z[1])];
  else if (t === T.Tricorn) w = [z[0], neg(z[1])];
  else if (t === T.Perpendicolare) {
    w = [ddAbs(z[0]), z[1]];
    deg = 2;
  }
  let q = Number.isInteger(deg) ? cpowDD(w, deg) : powFrac(w, deg);
  if (t === T.Celtic) q = [ddAbs(q[0]), q[1]];
  else if (t === T.Buffalo) q = [ddAbs(q[0]), ddAbs(q[1])];
  else if (t === T.Perpendicolare) q = [q[0], neg(q[1])];
  return [ddAdd(q[0], c[0]), ddAdd(q[1], c[1])];
}


// --- BigInt fixed point (below EXT_SCALE) ------------------------------------------

type CB = [bigint, bigint];
const absB = (a: bigint) => (a < 0n ? -a : a);

function cmulB(a: CB, b: CB, B: bigint): CB {
  return [(a[0] * b[0] - a[1] * b[1]) >> B, (a[0] * b[1] + a[1] * b[0]) >> B];
}

function cpowB(z: CB, n: number, B: bigint): CB {
  let r: CB | null = null;
  let b = z;
  for (let e = n; e > 0; e >>= 1) {
    if (e & 1) r = r ? cmulB(r, b, B) : b;
    if (e > 1) b = cmulB(b, b, B);
  }
  return r ?? [1n << B, 0n];
}

/** stepDD in fixed point (integer powers only). */
function stepB(z: CB, c: CB, t: number, n: number, B: bigint): CB {
  if (t === T['Lambda (logistica)']) return cmulB(c, cmulB(z, [(1n << B) - z[0], -z[1]], B), B);
  let w = z;
  let deg = n;
  if (t === T['Burning Ship']) w = [absB(z[0]), absB(z[1])];
  else if (t === T.Tricorn) w = [z[0], -z[1]];
  else if (t === T.Perpendicolare) {
    w = [absB(z[0]), z[1]];
    deg = 2;
  }
  let q = cpowB(w, deg, B);
  if (t === T.Celtic) q = [absB(q[0]), q[1]];
  else if (t === T.Buffalo) q = [absB(q[0]), absB(q[1])];
  else if (t === T.Perpendicolare) q = [q[0], -q[1]];
  return [q[0] + c[0], q[1] + c[1]];
}

// --- floatexp output -------------------------------------------------------------------

/** Exponent the shader uses for zero (a floatexp m · 2^e with m = 0). */
const FE_ZERO_E = -1e7;

/**
 * Writes (x, y) · 2^e0 as the shader's floatexp: float32 mantissas with max(|mx|, |my|) in
 * [1, 2) and a shared integer exponent.
 */
function putFE(out: Float32Array, k: number, x: number, y: number, e0: number): void {
  const a = Math.max(Math.abs(x), Math.abs(y));
  if (a === 0) {
    out.set([0, 0, FE_ZERO_E, 0], 4 * k);
    return;
  }
  let e = Math.floor(Math.log2(a));
  if (scale2(a, -e) >= 2) e++;
  else if (scale2(a, -e) < 1) e--;
  out[4 * k] = scale2(x, -e);
  out[4 * k + 1] = scale2(y, -e);
  out[4 * k + 2] = e + e0;
  out[4 * k + 3] = 0;
}

/** Floats per orbit entry in the reference texture (RGBA32F: mantissa x, y, exponent, unused). */
export const REF_STRIDE = 4;

/**
 * Orbit from z0 in double-double, as floatexp entries; stops after the first escaped value.
 * `types[(phase + i) % types.length]` is the map used at step i.
 */
function orbit(z0: CDD, c: CDD, maxIter: number, bail2: number, types: number[], phase: number, n: number, powFrac: typeof cpowFrac): Float32Array {
  let z = z0;
  const out = new Float32Array((maxIter + 1) * REF_STRIDE);
  let k = 0;
  for (; k <= maxIter; k++) {
    const x = z[0][0] + z[0][1];
    const y = z[1][0] + z[1][1];
    putFE(out, k, x, y, 0);
    if (!(x * x + y * y <= bail2)) {
      k++;
      break;
    }
    z = stepDD(z, c, types[(phase + k) % types.length], n, powFrac);
  }
  return out.subarray(0, Math.min(k, maxIter + 1) * REF_STRIDE);
}

/** The same in fixed point with `bits` fractional bits (tiny values keep their own exponent). */
function orbitB(z0: CB, c: CB, bits: number, maxIter: number, bail2: number, types: number[], phase: number, n: number): Float32Array {
  const B = BigInt(bits);
  const S = BigInt(bits - 60);
  const unit = pow2(-60);
  let z = z0;
  const out = new Float32Array((maxIter + 1) * REF_STRIDE);
  let k = 0;
  for (; k <= maxIter; k++) {
    // Top bits as doubles: enough for the bailout, and for the mantissas of values well above
    // their absolute resolution (2^-60 ≈ 8.7e-19: at 1e-4 still 1e-14 relative).
    const x = Number(z[0] >> S) * unit;
    const y = Number(z[1] >> S) * unit;
    if (Math.max(Math.abs(x), Math.abs(y)) > 1e-4) {
      putFE(out, k, x, y, 0);
    } else {
      const shift = Math.max(bitLength(absB(z[0])), bitLength(absB(z[1]))) - 60;
      const sh = (v: bigint) => Number(shift >= 0 ? v >> BigInt(shift) : v << BigInt(-shift));
      putFE(out, k, sh(z[0]), sh(z[1]), shift - bits);
    }
    if (!(x * x + y * y <= bail2)) {
      k++;
      break;
    }
    z = stepB(z, c, types[(phase + k) % types.length], n, B);
  }
  return out.subarray(0, Math.min(k, maxIter + 1) * REF_STRIDE);
}

export interface ReferenceOrbits {
  /** All orbits back to back, as floatexp entries (REF_STRIDE floats each). */
  data: Float32Array;
  /** Orbit at the reference point: entries [0, len). */
  len: number;
  /**
   * Orbits of the critical point, used when rebasing, one per phase of the Hybrid sequence
   * (crit[k] starts with the map of step k; one entry for other types): entries
   * [start, start + len). Rebasing means dz = z − critical point, so the orbit rebased onto
   * must start there. For the Mandelbrot-like (non-Julia) sets that is the reference orbit
   * itself for phase 0; for Julia the reference starts at the reference point, so separate
   * orbits are needed (rebasing onto it would make dz ≈ |point| and merge neighbouring pixels).
   */
  crit: { start: number; len: number }[];
  /**
   * Point the orbits were computed at (the view centre then), fixed point with `bits`
   * fractional bits: later views reuse them while the point stays near (see Renderer), the
   * shader adds the offset view centre − point to every pixel.
   */
  x: bigint;
  y: bigint;
  bits: number;
  /** Iterations computed (an orbit that escaped earlier is complete for any count). */
  iter: number;
  /** Computed in fixed point (isExt): pixels need floatexp deltas. */
  ext: boolean;
  /** Non-integer power computed in double-double (needsDDPower), good at any depth. */
  ddPower: boolean;
}

const juliaCritCache = new Map<string, Float32Array>();

/** Lambda's bailout is raised in the shader (filled Julia set reaches about 1 + 1/|λ|). */
function bailout2(p: Params, c: [number, number]): number {
  let bail = p.bailout;
  if (p.type === T['Lambda (logistica)']) bail = Math.max(bail, 2 + 2 / Math.max(Math.hypot(c[0], c[1]), 1e-3));
  return Math.max(bail * bail, 4);
}

/** Fractional bits of the reference point, for the view offset (and, when ext, the orbits). */
export const refBits = (p: Params) => (isExt(p) ? bitsFor(p.scale) + 40 : 192);

/**
 * Z_0 … Z_M at the view centre (Mandelbrot-like: Z_0 = critical point, c = centre; Julia:
 * Z_0 = centre, c = Julia constant), plus the critical orbits for rebasing, for `iter`
 * iterations. Orbits stop early if they escape. Burning Ship and Buffalo flip the imaginary
 * axis, as the shader does.
 */
export function referenceOrbit(p: Params, iter = effectiveIter(p)): ReferenceOrbits {
  const maxIter = iter;
  const ext = isExt(p);
  const bits = refBits(p);
  const B = BigInt(bits);
  const flip = p.type === T['Burning Ship'] || p.type === T.Buffalo ? -1 : 1;
  const [px, py] = centerFixed(p, bits);
  const critical = p.type === T['Lambda (logistica)'] ? 0.5 : 0;
  const types = p.type === T['Ibrido alternato'] ? hybridSequence(p.hybrid) : [p.type];
  // Integer powers are kept exact (multiplications in double-double or fixed point).
  const n = isFractionalPower(p) ? p.power : Math.round(p.power);
  const cxy: [number, number] = p.julia ? [p.juliaCx, flip * p.juliaCy] : [p.centerX, flip * p.centerY];
  const bail2 = bailout2(p, cxy);
  let run: (z0Point: boolean, phase: number) => Float32Array;
  if (ext) {
    const point: CB = [px, BigInt(flip) * py];
    const c: CB = p.julia ? [fromDouble(p.juliaCx, bits), fromDouble(flip * p.juliaCy, bits)] : point;
    const crit: CB = [critical ? 1n << (B - 1n) : 0n, 0n];
    run = (z0Point, phase) => orbitB(z0Point ? point : crit, c, bits, maxIter, bail2, types, phase, n);
  } else {
    const point: CDD = [
      [p.centerX, p.centerXLo],
      [flip * p.centerY, flip * p.centerYLo],
    ];
    const c: CDD = p.julia ? [[p.juliaCx, 0], [flip * p.juliaCy, 0]] : point;
    const crit: CDD = [[critical, 0], ZERO];
    const powFrac = needsDDPower(p) ? cpowFrac : cpowFrac64;
    run = (z0Point, phase) => orbit(z0Point ? point : crit, c, maxIter, bail2, types, phase, n, powFrac);
  }
  const parts: Float32Array[] = [run(p.julia, 0)];
  const crit: { start: number; len: number }[] = [];
  let offset = parts[0].length / REF_STRIDE;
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
      const key = p.julia ? [p.type, n, rotation, p.juliaCx, p.juliaCy, maxIter, bail2, ext ? bits : 0, needsDDPower(p)].join() : '';
      let o = key ? juliaCritCache.get(key) : undefined;
      if (o) juliaCritCache.delete(key);
      else o = run(false, k);
      if (key) {
        juliaCritCache.set(key, o);
        if (juliaCritCache.size > 16) juliaCritCache.delete(juliaCritCache.keys().next().value!);
      }
      entry = { start: offset, len: o.length / REF_STRIDE };
      parts.push(o);
      offset += o.length / REF_STRIDE;
    }
    byRotation.set(rotation, entry);
    crit.push(entry);
  }
  const data = new Float32Array(offset * REF_STRIDE);
  let at = 0;
  for (const part of parts) {
    data.set(part, at);
    at += part.length;
  }
  return { data, len: parts[0].length / REF_STRIDE, crit, x: px, y: py, bits, iter: maxIter, ext, ddPower: needsDDPower(p) };
}

/** View centre − reference point (unflipped plane coordinates), as doubles. */
export function refOffset(p: Params, ref: Pick<ReferenceOrbits, 'x' | 'y' | 'bits'>): [number, number] {
  const [cx, cy] = centerFixed(p, ref.bits);
  return [toDouble(cx - ref.x, ref.bits), toDouble(cy - ref.y, ref.bits)];
}
