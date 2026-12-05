/**
 * Bilinear approximation (BLA) of the perturbation steps, to skip iterations in deep zooms.
 *
 * While the pixel offset dz is small next to the reference value Z, one step is linear:
 * dz' ≈ A dz + B dc (A, B real 2×2 matrices: abs() folds and the conjugate are not complex
 * multiplications). Steps chain into one: x then y gives A = A_y A_x, B = A_y B_x + B_y, valid
 * while |dz| < r with r = min(r_x, (r_y − |B_x| |dc|max) / |A_x|). A table holds, for each
 * orbit, level l entries covering 2^l steps from every multiple of 2^l; the shader takes the
 * longest valid one. Entries are floatexp (mantissas + shared exponent): A grows like the
 * orbit derivative, far beyond float range.
 */
import { scale2 } from './fixed';
import { FRACTAL_TYPES } from './params';

const T = FRACTAL_TYPES;

/** float32 relative precision: nonlinear terms below this are invisible. */
const EPS = 2 ** -24;

/** Texels (RGBA32F) per table entry: (log2 r, exponent of A, exponent of B, 0), A, B. */
export const BLA_TEXELS = 3;

/** 2×2 matrix (column-major a, b, c, d = [[a, c], [b, d]]) times 2^e. */
interface M {
  m: [number, number, number, number];
  e: number;
}

const norm = (x: M) => Math.hypot(...x.m);
const log2Norm = (x: M) => {
  const n = norm(x);
  return n === 0 ? -Infinity : Math.log2(n) + x.e;
};

/** Keeps mantissas near 1 (the shader reads them as float32). */
function normalise(x: M): M {
  const a = Math.max(...x.m.map(Math.abs));
  if (a === 0 || !Number.isFinite(a)) return { m: [0, 0, 0, 0], e: -1e7 };
  const k = Math.floor(Math.log2(a));
  const s = 2 ** -k;
  return { m: [x.m[0] * s, x.m[1] * s, x.m[2] * s, x.m[3] * s], e: x.e + k };
}

function mul(x: M, y: M): M {
  const [a, b, c, d] = x.m;
  const [p, q, r, s] = y.m;
  return normalise({ m: [a * p + c * q, b * p + d * q, a * r + c * s, b * r + d * s], e: x.e + y.e });
}

function add(x: M, y: M): M {
  if (x.e < y.e) [x, y] = [y, x];
  const f = scale2(1, y.e - x.e);
  return normalise({ m: [x.m[0] + y.m[0] * f, x.m[1] + y.m[1] * f, x.m[2] + y.m[2] * f, x.m[3] + y.m[3] * f], e: x.e });
}

/** Multiplication by the complex number (re, im) as a matrix. */
const cplx = (re: number, im: number): M => normalise({ m: [re, im, -im, re], e: 0 });
const diag = (a: number, d: number): M => ({ m: [a, 0, 0, d], e: 0 });
const IDENTITY = diag(1, 1);

function cpow(x: number, y: number, n: number): [number, number] {
  let rx = 1;
  let ry = 0;
  for (let k = 0; k < n; k++) [rx, ry] = [rx * x - ry * y, rx * y + ry * x];
  return [rx, ry];
}

interface Step {
  A: M;
  B: M;
  /** log2 of the validity radius. */
  r: number;
}

/** Linearisation of one step of type t at Z (= shader perturbStep to first order). */
function linear(X: number, Y: number, t: number, n: number, C: [number, number]): Step {
  if (t === T['Lambda (logistica)']) {
    // c z (1 − z): A = C (1 − 2Z), B = Z (1 − Z) (the dc term).
    const [ux, uy] = [1 - 2 * X, -2 * Y];
    const [zx, zy] = [X * (1 - X) + Y * Y, Y * (1 - X) - X * Y];
    const lu = Math.hypot(ux, uy);
    const lz = Math.hypot(zx, zy);
    const r = Math.min(EPS * lu, lu > 0 ? (EPS * lz) / lu : 0);
    return { A: cplx(C[0] * ux - C[1] * uy, C[0] * uy + C[1] * ux), B: cplx(zx, zy), r: Math.log2(r) };
  }
  let deg = n;
  let fold = IDENTITY;
  let Wx = X;
  let Wy = Y;
  let r = Infinity;
  if (t === T['Burning Ship']) {
    fold = diag(Math.sign(X) || 1, Math.sign(Y) || 1);
    Wx = Math.abs(X);
    Wy = Math.abs(Y);
    r = Math.min(Math.abs(X), Math.abs(Y));
  } else if (t === T.Tricorn) {
    fold = diag(1, -1);
    Wy = -Y;
  } else if (t === T.Perpendicolare) {
    fold = diag(Math.sign(X) || 1, 1);
    Wx = Math.abs(X);
    r = Math.abs(X);
    deg = 2;
  }
  // g(W) = W^deg: derivative deg · W^(deg−1); second-order term relative to the first ≈ (deg−1)/2 · |w|/|W|.
  const [dx, dy] = cpow(Wx, Wy, deg - 1);
  const gx = deg * dx;
  const gy = deg * dy;
  const lw = Math.hypot(Wx, Wy);
  r = Math.min(r, (2 * EPS * lw) / (deg - 1));
  let A = mul(cplx(gx, gy), fold);
  if (t === T.Celtic || t === T.Buffalo) {
    // abs() after the power: the sign of P = W^deg must not change, |dP| ≈ |g'| |dz|.
    const [px, py] = cpow(Wx, Wy, deg);
    const lg = Math.hypot(gx, gy);
    const room = t === T.Celtic ? Math.abs(px) : Math.min(Math.abs(px), Math.abs(py));
    r = Math.min(r, lg > 0 ? room / lg : 0);
    A = mul(diag(Math.sign(px) || 1, t === T.Buffalo ? Math.sign(py) || 1 : 1), A);
  } else if (t === T.Perpendicolare) {
    A = mul(diag(1, -1), A);
  }
  return { A, B: IDENTITY, r: Math.log2(r) };
}

/** Chains x (first) then y; dcLog = log2 |dc|max (−∞ for Julia sets). */
function merge(x: Step, y: Step, dcLog: number): Step {
  const A = mul(y.A, x.A);
  const B = add(mul(y.A, x.B), y.B);
  // (r_y − |B_x| |dc|) / |A_x|, in log2.
  const lb = log2Norm(x.B) + dcLog;
  let ry = -Infinity;
  if (lb < y.r) ry = y.r + Math.log2(1 - 2 ** (lb - y.r));
  // A_x = 0 (the step at Z = 0) maps every dz to the same point: no bound from y then, but
  // −∞ − (−∞) is NaN, which must not become a valid radius.
  const r = Math.min(x.r, ry - log2Norm(x.A));
  return { A, B, r: Number.isNaN(r) ? -Infinity : r };
}

export interface BlaTable {
  /** Texels, BLA_TEXELS per entry. */
  data: Float32Array;
  /** First entry of each orbit's table, by orbit start in the reference texture. */
  starts: Map<number, number>;
}

/**
 * Tables for orbits given as floatexp entries (deep.ts REF_STRIDE layout) at `start`, `len`;
 * `types(phase, m)` the map of step m. Per orbit with E = len − 1 steps: level l has E >> l
 * entries (entry j covers steps j·2^l … (j+1)·2^l), levels back to back.
 */
export function buildBla(
  ref: Float32Array,
  orbits: { start: number; len: number; phase: number }[],
  type: (phase: number, m: number) => number,
  n: number,
  C: [number, number],
  dcLog: number,
): BlaTable {
  const starts = new Map<number, number>();
  const chunks: Float32Array[] = [];
  let total = 0;
  for (const o of orbits) {
    if (starts.has(o.start)) continue;
    const E = o.len - 1;
    starts.set(o.start, total);
    let level: Step[] = [];
    for (let m = 0; m < E; m++) {
      const k = 4 * (o.start + m);
      const X = scale2(ref[k], ref[k + 2]);
      const Y = scale2(ref[k + 1], ref[k + 2]);
      level.push(linear(X, Y, type(o.phase, m), n, C));
    }
    while (level.length > 0) {
      const out = new Float32Array(level.length * BLA_TEXELS * 4);
      level.forEach((s, j) => {
        const o4 = j * BLA_TEXELS * 4;
        out[o4] = Number.isFinite(s.r) ? s.r : -1e30;
        out[o4 + 1] = s.A.e;
        out[o4 + 2] = s.B.e;
        out.set(s.A.m, o4 + 4);
        out.set(s.B.m, o4 + 8);
      });
      chunks.push(out);
      total += level.length;
      const next: Step[] = [];
      for (let j = 0; j + 1 < level.length; j += 2) next.push(merge(level[j], level[j + 1], dcLog));
      level = next;
    }
  }
  const data = new Float32Array(total * BLA_TEXELS * 4);
  let at = 0;
  for (const c of chunks) {
    data.set(c, at);
    at += c.length;
  }
  return { data, starts };
}
