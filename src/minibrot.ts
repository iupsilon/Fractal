/**
 * Minibrot finder for the Mandelbrot set z^d + c (integer d ≥ 2): the period of the nearest
 * atom from the ball method, its nucleus by Newton's method on z_p(c) = 0, its size from the
 * nucleus orbit. Arbitrary precision (fixed.ts: n / 2^bits), so it works at any zoom. Pure
 * functions: runs in a worker (minibrotWorker.ts) and in tests.
 */
import { scale2, toDouble } from './fixed';

type C = [bigint, bigint];

const cmul = (a: C, b: C, bits: bigint): C => [(a[0] * b[0] - a[1] * b[1]) >> bits, (a[0] * b[1] + a[1] * b[0]) >> bits];
/** z^k for k ≥ 1. */
function cpow(z: C, k: number, bits: bigint): C {
  let r = z;
  for (let i = 1; i < k; i++) r = cmul(r, z, bits);
  return r;
}
const abs = (z: C, bits: number) => Math.hypot(toDouble(z[0], bits), toDouble(z[1], bits));

/**
 * Lowest period p whose atom meets the disk of radius `radius` around c: the first n for which
 * a ball containing z_n of every point of the disk contains 0. 0 when none up to maxPeriod (the
 * ball outgrows the set, or the centre escapes).
 */
export function findPeriod(c: C, bits: number, radius: number, degree: number, maxPeriod: number): number {
  const B = BigInt(bits);
  let z: C = [0n, 0n];
  let r = 0;
  for (let n = 1; n <= maxPeriod; n++) {
    const az = abs(z, bits);
    // |(z + e)^d − z^d| ≤ (|z| + r)^d − |z|^d for |e| ≤ r, written as r · Σ (|z| + r)^k |z|^(d−1−k)
    // (the difference itself cancels to 0 when r ≪ |z|); plus the disk of c.
    let sum = 0;
    for (let k = 0; k < degree; k++) sum += (az + r) ** k * az ** (degree - 1 - k);
    r = r * sum + radius;
    z = cpow(z, degree, B);
    z = [z[0] + c[0], z[1] + c[1]];
    const a = abs(z, bits);
    if (a <= r) return n;
    if (a > 4 || r > 4) return 0;
  }
  return 0;
}

const bitLen = (v: bigint) => (v < 0n ? -v : v).toString(2).length;

/**
 * A complex fixed-point value as doubles times 2^shift: dz can be far beyond double range,
 * z far below it, so each is scaled on its own.
 */
function toScaled(v: C): [number, number, number] {
  const shift = Math.max(0, Math.max(bitLen(v[0]), bitLen(v[1])) - 60);
  const S = BigInt(shift);
  return [Number(v[0] >> S), Number(v[1] >> S), shift];
}

/** Δc = num / den for fixed-point values, as a fixed-point value (53 bits); null for den = 0. */
function cdivFixed(num: C, den: C, bits: number): C | null {
  const [nx, ny, ns] = toScaled(num);
  const [dx, dy, ds] = toScaled(den);
  const d = dx * dx + dy * dy;
  if (!(d > 0)) return null;
  // Both carry the 2^bits factor, which cancels: the quotient is (q · 2^(ns − ds)) · 2^bits.
  const k = ns - ds + bits;
  const toFixed = (q: number): bigint => {
    if (q === 0 || !Number.isFinite(q)) return 0n;
    const e = Math.floor(Math.log2(Math.abs(q))) - 60;
    const m = BigInt(Math.round(scale2(q, -e)));
    const s = e + k;
    return s >= 0 ? m << BigInt(s) : m >> BigInt(-s);
  };
  return [toFixed((nx * dx + ny * dy) / d), toFixed((ny * dx - nx * dy) / d)];
}

/**
 * Nucleus of period p near c (z_p = 0), Newton's method from c. Null when it does not converge
 * to within `tol` (in plane units) after `maxSteps`.
 */
export function findNucleus(c0: C, bits: number, period: number, degree: number, tol: number, maxSteps = 64): C | null {
  const B = BigInt(bits);
  const one = 1n << B;
  let c = c0;
  for (let step = 0; step < maxSteps; step++) {
    let z: C = [0n, 0n];
    let dz: C = [0n, 0n];
    for (let i = 0; i < period; i++) {
      // dz' = d z^(d−1) dz + 1, z' = z^d + c
      const zd1 = degree === 2 ? z : cpow(z, degree - 1, B);
      const t = cmul(zd1, dz, B);
      dz = [BigInt(degree) * t[0] + one, BigInt(degree) * t[1]];
      const zd = cmul(zd1, z, B);
      z = [zd[0] + c[0], zd[1] + c[1]];
    }
    const delta = cdivFixed(z, dz, bits);
    if (!delta) return null; // critical point of z_p: no Newton step
    c = [c[0] - delta[0], c[1] - delta[1]];
    if (abs(delta, bits) <= tol) return c;
  }
  return null;
}

/**
 * Approximate radius of the minibrot with nucleus c and period p (Claude Heiland-Allen's
 * estimate 1 / (β λ^(d/(d−1))), λ = product of the orbit's derivatives, β = Σ 1 / partial
 * products). λ is kept as a normalised complex number and a power of two: it can exceed the
 * double range.
 */
export function minibrotSize(c: C, bits: number, period: number, degree: number): number {
  const B = BigInt(bits);
  let z: C = [0n, 0n];
  let lx = 1;
  let ly = 0;
  let le = 0; // λ = (lx + i ly) · 2^le
  let bx = 1;
  let by = 0;
  for (let j = 1; j < period; j++) {
    z = cpow(z, degree, B);
    z = [z[0] + c[0], z[1] + c[1]];
    // λ ← d z^(d−1) λ
    let gx = toDouble(z[0], bits);
    let gy = toDouble(z[1], bits);
    let px = 1;
    let py = 0;
    for (let k = 1; k < degree; k++) [px, py] = [px * gx - py * gy, px * gy + py * gx];
    [gx, gy] = [degree * px, degree * py];
    [lx, ly] = [lx * gx - ly * gy, lx * gy + ly * gx];
    const m = Math.max(Math.abs(lx), Math.abs(ly));
    if (m === 0) return 0;
    const k = Math.floor(Math.log2(m));
    lx = scale2(lx, -k);
    ly = scale2(ly, -k);
    le += k;
    // β ← β + 1/λ (negligible once λ is huge; 2^−le through scale2: λ may also be tiny)
    if (le < 1000) {
      const s = scale2(1, -le) / (lx * lx + ly * ly);
      bx += lx * s;
      by -= ly * s;
    }
  }
  // log2 |size| = −(log2 |β| + d/(d−1) · log2 |λ|)
  const log2l = Math.log2(Math.hypot(lx, ly)) + le;
  const log2Size = -(Math.log2(Math.hypot(bx, by)) + (degree / (degree - 1)) * log2l);
  return scale2(1, log2Size);
}

/**
 * Exact period of the nucleus c found for period p: Newton on z_p = 0 also lands on nuclei of
 * periods q dividing p (z_q = 0 makes z_p = 0). The smallest q | p with |z_q| ≤ tol.
 */
export function exactPeriod(c: C, bits: number, period: number, degree: number, tol: number): number {
  const B = BigInt(bits);
  let z: C = [0n, 0n];
  for (let q = 1; q < period; q++) {
    z = cpow(z, degree, B);
    z = [z[0] + c[0], z[1] + c[1]];
    if (period % q === 0 && abs(z, bits) <= tol) return q;
  }
  return period;
}

export interface MinibrotRequest {
  x: bigint;
  y: bigint;
  bits: number;
  /** Search radius around (x, y), plane units. */
  radius: number;
  degree: number;
  maxPeriod: number;
}

export type MinibrotResult =
  | { ok: true; x: bigint; y: bigint; bits: number; period: number; size: number }
  | { ok: false; reason: 'period' | 'newton' | 'far' | 'error'; message?: string };

/** Mandelbrot sets the finder handles: z^d + c with an integer d (not Julia sets, no folds). */
export const minibrotCapable = (p: { family: number; type: number; julia: boolean; power: number }, complex: number, mandelbrot: number) =>
  p.family === complex && p.type === mandelbrot && !p.julia && Number.isInteger(p.power) && p.power >= 2;

/** The whole search: period, nucleus (within a few radii of the start), size. */
export function findMinibrot(q: MinibrotRequest): MinibrotResult {
  const found = findPeriod([q.x, q.y], q.bits, q.radius, q.degree, q.maxPeriod);
  if (!found) return { ok: false, reason: 'period' };
  const tol = q.radius * 2 ** -40;
  const c = findNucleus([q.x, q.y], q.bits, found, q.degree, tol);
  if (!c) return { ok: false, reason: 'newton' };
  const dist = abs([c[0] - q.x, c[1] - q.y], q.bits);
  if (dist > 4 * q.radius) return { ok: false, reason: 'far' };
  const period = exactPeriod(c, q.bits, found, q.degree, tol);
  return { ok: true, x: c[0], y: c[1], bits: q.bits, period, size: minibrotSize(c, q.bits, period, q.degree) };
}
