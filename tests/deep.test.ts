import { describe, expect, it } from 'vitest';
import { REF_STRIDE, bigCenter, centerDelta, ddAdd, ddMul, effectiveIter, moveCenter, referenceOrbit, setCenterDecimal } from '../src/deep';
import { scale2, toDecimal, fromDecimal } from '../src/fixed';
import { FRACTAL_TYPES, createDefaultParams, type Params } from '../src/params';

/** Reference orbit entry k as a double. */
function entry(data: Float32Array, k: number): [number, number] {
  const i = k * REF_STRIDE;
  return [scale2(data[i], data[i + 2]), scale2(data[i + 1], data[i + 2])];
}

const params = (patch: Partial<Params>): Params => Object.assign(createDefaultParams(), patch);

describe('double-double', () => {
  it('keeps the low part that float64 drops', () => {
    const s = ddAdd([1, 0], [1e-20, 0]);
    expect(s[0]).toBe(1);
    expect(s[1]).toBe(1e-20);
    // (1 + 2^-40)² = 1 + 2^-39 + 2^-80
    const p = ddMul([1 + 2 ** -40, 0], [1 + 2 ** -40, 0]);
    expect(p[0]).toBe(1 + 2 ** -39);
    expect(p[1]).toBe(2 ** -80);
  });
});

describe('view centre', () => {
  it('moveCenter accumulates steps far below double precision', () => {
    const p = params({ centerX: -0.75, centerY: 0.1, scale: 1e-30 });
    for (let i = 0; i < 1000; i++) moveCenter(p, 1e-33, -2e-33);
    expect(bigCenter(p)).toBe(true);
    const origin = params({ centerX: -0.75, centerY: 0.1, scale: 1e-30 });
    const [dx, dy] = centerDelta(p, origin);
    expect(dx).toBeCloseTo(1e-30, 40);
    expect(dy).toBeCloseTo(-2e-30, 40);
  });

  it('setCenterDecimal keeps the exact digits and their double-double rounding', () => {
    const p = params({});
    const x = '-1.7548776662466927600495088963585286918946066177727931';
    setCenterDecimal(p, x, '0');
    expect(bigCenter(p)).toBe(true);
    expect(p.centerX).toBe(-1.7548776662466927);
    expect(Math.abs(p.centerXLo)).toBeLessThan(1e-16);
    expect(toDecimal(fromDecimal(p.centerXBig, 200), 200, 30)).toBe(x.slice(0, 33));
  });
});

describe('reference orbits', () => {
  it('double-double and fixed-point orbits agree', () => {
    const centre = { centerX: -0.743643887037151, centerY: 0.13182590420533 };
    const dd = referenceOrbit(params({ ...centre, scale: 1e-20, autoIter: false, maxIter: 200 }));
    const ext = referenceOrbit(params({ ...centre, scale: 1e-26, autoIter: false, maxIter: 200 }));
    expect(dd.ext).toBe(false);
    expect(ext.ext).toBe(true);
    for (const k of [1, 10, 50, 100]) {
      const [ax, ay] = entry(dd.data, k);
      const [bx, by] = entry(ext.data, k);
      // float32 mantissas in the texture: agreement to float precision.
      expect(Math.abs(ax - bx)).toBeLessThan(1e-6 * Math.max(1, Math.abs(ax)));
      expect(Math.abs(ay - by)).toBeLessThan(1e-6 * Math.max(1, Math.abs(ay)));
    }
  });

  it('matches a plain double iteration while it is accurate', () => {
    const p = params({ centerX: -0.1, centerY: 0.65, scale: 1e-6, autoIter: false, maxIter: 30 });
    const ref = referenceOrbit(p);
    let x = 0;
    let y = 0;
    for (let k = 0; k <= 10; k++) {
      const [ex, ey] = entry(ref.data, k);
      expect(ex).toBeCloseTo(x, 5);
      expect(ey).toBeCloseTo(y, 5);
      [x, y] = [x * x - y * y - 0.1, 2 * x * y + 0.65];
    }
  });

  it('Burning Ship flips the imaginary axis like the shader', () => {
    const p = params({ type: FRACTAL_TYPES['Burning Ship'], centerX: -1.76, centerY: 0.03, scale: 1e-6, autoIter: false, maxIter: 5 });
    const ref = referenceOrbit(p);
    // z1 = c with c = (x, −y).
    const [x1, y1] = entry(ref.data, 1);
    expect(x1).toBeCloseTo(-1.76, 6);
    expect(y1).toBeCloseTo(-0.03, 6);
  });

  it('non-integer powers agree between float64 and double-double references', () => {
    const centre = { centerX: -0.5, centerY: 0.55, power: 2.5, autoIter: false, maxIter: 20 };
    const a = referenceOrbit(params({ ...centre, scale: 1e-11 }));
    const b = referenceOrbit(params({ ...centre, scale: 1e-13 }));
    expect(b.ddPower).toBe(true);
    expect(a.ddPower).toBe(false);
    for (let k = 1; k < Math.min(a.len, b.len, 10); k++) {
      const [ax, ay] = entry(a.data, k);
      const [bx, by] = entry(b.data, k);
      expect(ax).toBeCloseTo(bx, 5);
      expect(ay).toBeCloseTo(by, 5);
    }
  });

  it('auto iterations grow with zoom and respect the cap', () => {
    const shallow = effectiveIter(params({ scale: 1 }));
    const deep = effectiveIter(params({ scale: 1e-100 }));
    expect(deep).toBeGreaterThan(shallow);
    expect(effectiveIter(params({ scale: 1e-300, maxIter: 5000 }))).toBeLessThanOrEqual(100_000);
  });
});
