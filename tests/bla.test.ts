import { describe, expect, it } from 'vitest';
import { BLA_TEXELS, buildBla } from '../src/bla';
import { REF_STRIDE, referenceOrbit } from '../src/deep';
import { scale2 } from '../src/fixed';
import { createDefaultParams } from '../src/params';

describe('bilinear approximation', () => {
  const p = Object.assign(createDefaultParams(), { centerX: -0.743643887037151, centerY: 0.13182590420533, scale: 1e-10, autoIter: false, maxIter: 300 });
  const ref = referenceOrbit(p);
  const Z = (m: number): [number, number] => {
    const i = m * REF_STRIDE;
    return [scale2(ref.data[i], ref.data[i + 2]), scale2(ref.data[i + 1], ref.data[i + 2])];
  };
  const dc: [number, number] = [3e-12, -2e-12];
  const dcLog = Math.log2(Math.hypot(...dc));
  const table = buildBla(ref.data, [{ start: 0, len: ref.len, phase: 0 }], () => 0, 2, [p.centerX, p.centerY], dcLog);
  const E = ref.len - 1;

  /** Entry j of level l: log2 r, A, B (A·v and B·v as functions). */
  function entryOf(l: number, j: number) {
    let start = 0;
    for (let k = 0; k < l; k++) start += E >> k;
    const o = (start + j) * BLA_TEXELS * 4;
    const d = table.data;
    const mat = (at: number, e: number) => (v: [number, number]): [number, number] => [
      scale2(d[at] * v[0] + d[at + 2] * v[1], e),
      scale2(d[at + 1] * v[0] + d[at + 3] * v[1], e),
    ];
    return { r: d[o], A: mat(o + 4, d[o + 1]), B: mat(o + 8, d[o + 2]) };
  }

  /** Direct perturbation: dz' = 2 Z dz + dz² + dc, from step m, n steps. */
  function direct(dz: [number, number], m: number, n: number): [number, number] {
    let [x, y] = dz;
    for (let k = m; k < m + n; k++) {
      const [X, Y] = Z(k);
      [x, y] = [2 * (X * x - Y * y) + x * x - y * y + dc[0], 2 * (X * y + Y * x) + 2 * x * y + dc[1]];
    }
    return [x, y];
  }

  it('one entry per step at level 0, halving per level', () => {
    let total = 0;
    for (let l = 0; E >> l > 0; l++) total += E >> l;
    expect(table.data.length).toBe(total * BLA_TEXELS * 4);
  });

  for (const l of [0, 3, 5]) {
    it(`a valid level-${l} skip matches ${2 ** l} perturbation steps`, () => {
      const span = 2 ** l;
      const dz0: [number, number] = [1e-15, 5e-16];
      const lz = Math.log2(Math.hypot(...dz0));
      // First entry of this level valid for dz0 (the table rejects the others).
      let j = 0;
      while (j < E >> l && !(lz < entryOf(l, j).r)) j++;
      expect(j).toBeLessThan(E >> l);
      const m = j * span;
      const e = entryOf(l, j);
      const a = e.A(dz0);
      const b = e.B(dc);
      const bla: [number, number] = [a[0] + b[0], a[1] + b[1]];
      const want = direct(dz0, m, span);
      const err = Math.hypot(bla[0] - want[0], bla[1] - want[1]) / Math.hypot(...want);
      expect(err).toBeLessThan(1e-4);
    });
  }

  it('every entry that claims validity is accurate', () => {
    const dz0: [number, number] = [2e-14, -1e-14];
    const lz = Math.log2(Math.hypot(...dz0));
    let checked = 0;
    for (const l of [1, 2, 4]) {
      const span = 2 ** l;
      for (let j = 0; j < E >> l; j++) {
        const e = entryOf(l, j);
        if (!(lz < e.r)) continue;
        const a = e.A(dz0);
        const b = e.B(dc);
        const want = direct(dz0, j * span, span);
        const err = Math.hypot(a[0] + b[0] - want[0], a[1] + b[1] - want[1]) / Math.hypot(...want);
        expect(err).toBeLessThan(1e-3);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('marks entries with an invalid radius so they never apply', () => {
    // Somewhere the radius is −∞ (e.g. a step at Z = 0): stored as −1e30.
    const all = [];
    for (let i = 0; i < table.data.length; i += BLA_TEXELS * 4) all.push(table.data[i]);
    expect(all.every((r) => Number.isFinite(r))).toBe(true);
  });
});
