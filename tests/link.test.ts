import { describe, expect, it } from 'vitest';
import { hashFromParams, paramsFromHash } from '../src/link';
import { createDefaultParams, restoreParams } from '../src/params';

describe('shareable links', () => {
  it('defaults give an empty hash', () => {
    expect(hashFromParams(createDefaultParams())).toBe('');
  });

  it('round-trips every changed parameter exactly', () => {
    const p = createDefaultParams();
    Object.assign(p, {
      type: 17,
      lyapSeq: 'AABAB',
      centerX: -0.743643887037151,
      centerXLo: 1.2345678901234567e-17,
      centerXBig: '-0.74364388703715101234567890123456789',
      centerYBig: '0.131825904205330000001',
      scale: 1.5e-250,
      palA: [0.1, 0.2, 0.3],
    });
    const hash = hashFromParams(p);
    const back = createDefaultParams();
    restoreParams(back, { ...createDefaultParams(), ...paramsFromHash(hash)! });
    expect(back).toEqual(p);
  });

  it('ignores hashes that are not links', () => {
    expect(paramsFromHash('')).toBeNull();
    expect(paramsFromHash('#section')).toBeNull();
    expect(paramsFromHash('#p=%7Bbroken')).toBeNull();
    expect(paramsFromHash(`#p=${encodeURIComponent('[1,2]')}`)).toBeNull();
  });

  it('restoreParams sanitises what a link brings', () => {
    const p = createDefaultParams();
    restoreParams(p, { ...createDefaultParams(), ...paramsFromHash(`#p=${encodeURIComponent(JSON.stringify({ maxIter: 1e9, type: 99, lyapSeq: 'xyz', scale: -1 }))}`)! });
    expect(p.maxIter).toBe(5000);
    expect(p.type).toBe(0);
    expect(p.lyapSeq).toBe('AB');
    expect(p.scale).toBeGreaterThan(0);
  });
});
