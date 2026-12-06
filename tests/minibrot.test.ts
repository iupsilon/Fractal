import { describe, expect, it } from 'vitest';
import { fromDouble, fromDecimal, toDouble } from '../src/fixed';
import { exactPeriod, findMinibrot, findNucleus, findPeriod, minibrotCapable, minibrotSize } from '../src/minibrot';

const BITS = 160;
const fx = (v: number) => fromDouble(v, BITS);

describe('minibrot finder', () => {
  it('finds the main cardioid (period 1) and the period-2 bulb', () => {
    expect(findPeriod([fx(0.1), fx(0.05)], BITS, 0.15, 2, 100)).toBe(1);
    expect(findPeriod([fx(-1.02), fx(0.01)], BITS, 0.05, 2, 100)).toBe(2);
    const c = findNucleus([fx(-0.9), fx(0.05)], BITS, 2, 2, 1e-30)!;
    expect(toDouble(c[0], BITS)).toBeCloseTo(-1, 14);
    expect(Math.abs(toDouble(c[1], BITS))).toBeLessThan(1e-30);
  });

  it('finds the period-3 airship minibrot on the antenna', () => {
    const r = findMinibrot({ x: fx(-1.7549), y: 0n, bits: BITS, radius: 0.01, degree: 2, maxPeriod: 1000 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.period).toBe(3);
    // Nucleus of the period-3 real minibrot: root of c³ + 2c² + c + 1.
    expect(toDouble(r.x, BITS)).toBeCloseTo(-1.754877666246693, 13);
    // Its size is about 0.019 (cardioid width ~ 4·size along the axis).
    expect(r.size).toBeGreaterThan(0.01);
    expect(r.size).toBeLessThan(0.03);
  });

  it('works far below double precision', () => {
    // A view of 1e-40 around a point near the period-3 nucleus: same nucleus, found exactly.
    const bits = 256;
    const x = fromDecimal('-1.75487766624669276004950889635852869189460661', bits);
    const r = findMinibrot({ x: x + (1n << BigInt(bits - 130)), y: 0n, bits, radius: 1e-38, degree: 2, maxPeriod: 1000 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.period).toBe(3);
    const diff = toDouble(r.x - x, bits);
    // The decimal itself is a truncated root (residual ~1e-44): agreement well below the view.
    expect(Math.abs(diff)).toBeLessThan(1e-40);
  });

  it('size shrinks with period along the antenna', () => {
    const a = minibrotSize([fx(-1.754877666246693), 0n], BITS, 3, 2);
    const c4 = findNucleus([fx(-1.9408), 0n], BITS, 4, 2, 1e-30)!;
    const b = minibrotSize(c4, BITS, 4, 2);
    expect(b).toBeLessThan(a);
  });

  it('handles higher powers', () => {
    // z³ + c: period-2 bulbs at c = ±i... nucleus of z³ + c with z_2 = c³ + c = 0: c = ±i.
    const c = findNucleus([fx(0.05), fx(0.95)], BITS, 2, 3, 1e-30)!;
    expect(toDouble(c[0], BITS)).toBeCloseTo(0, 14);
    expect(toDouble(c[1], BITS)).toBeCloseTo(1, 14);
  });

  it('reports the exact period when Newton lands on a divisor nucleus', () => {
    // c = −1 is the period-2 nucleus: z_4 = 0 too, but its period is 2.
    expect(exactPeriod([fx(-1), 0n], BITS, 4, 2, 1e-30)).toBe(2);
    expect(exactPeriod([fx(-1.754877666246693), 0n], BITS, 6, 2, 1e-12)).toBe(3);
    expect(exactPeriod([fx(-1.754877666246693), 0n], BITS, 3, 2, 1e-12)).toBe(3);
  });

  it('fails cleanly: no atom in reach, or a nucleus far from the view', () => {
    // Outside the set: the centre escapes before any ball contains 0.
    expect(findMinibrot({ x: fx(1), y: fx(1), bits: BITS, radius: 1e-3, degree: 2, maxPeriod: 1000 })).toEqual({ ok: false, reason: 'period' });
    // Period cap too low for the atoms near a deep point.
    expect(findMinibrot({ x: fx(-0.743643887037151), y: fx(0.13182590420533), bits: BITS, radius: 1e-13, degree: 2, maxPeriod: 10 }).ok).toBe(false);
  });

  it('degree 3: period, nucleus and a size between the period-2 bulb and the main set', () => {
    const r = findMinibrot({ x: fx(0.02), y: fx(1.01), bits: BITS, radius: 0.05, degree: 3, maxPeriod: 100 });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.period).toBe(2);
    expect(toDouble(r.y, BITS)).toBeCloseTo(1, 12);
    expect(r.size).toBeGreaterThan(0.01);
    expect(r.size).toBeLessThan(1);
  });

  it('starting on a nucleus of a divisor period stays there, and exactPeriod tells', () => {
    // c = 0 solves z_2 = 0 (it is the period-1 nucleus): Newton takes a zero step.
    const c = findNucleus([0n, 0n], BITS, 2, 2, 1e-30)!;
    expect(c).toEqual([0n, 0n]);
    expect(exactPeriod(c, BITS, 2, 2, 1e-30)).toBe(1);
  });

  it('applies to the Mandelbrot with an integer power only', () => {
    const base = { family: 0, type: 0, julia: false, power: 2 };
    expect(minibrotCapable(base, 0, 0)).toBe(true);
    expect(minibrotCapable({ ...base, julia: true }, 0, 0)).toBe(false);
    expect(minibrotCapable({ ...base, power: 2.5 }, 0, 0)).toBe(false);
    expect(minibrotCapable({ ...base, type: 1 }, 0, 0)).toBe(false);
  });
});
