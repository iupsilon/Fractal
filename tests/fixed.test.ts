import { describe, expect, it } from 'vitest';
import { bitLength, decimals, fromDecimal, fromDouble, pow2, scale2, toDecimal, toDouble } from '../src/fixed';

describe('fixed point', () => {
  it('scale2 and pow2 reach far beyond ±1023 without overflow in between', () => {
    expect(scale2(2 ** -600, 1500)).toBe(2 ** 900);
    expect(scale2(3, -1070)).toBe(3 * 2 ** -1070);
    expect(scale2(2 ** 600, -1200)).toBe(2 ** -600);
    expect(pow2(1023)).toBe(2 ** 1023);
    expect(pow2(-1074)).toBe(2 ** -1074);
  });

  it('bitLength counts the bits of |n|', () => {
    expect(bitLength(0n)).toBe(0);
    expect(bitLength(1n)).toBe(1);
    expect(bitLength(255n)).toBe(8);
    expect(bitLength(-256n)).toBe(9);
    expect(bitLength(1n << 1000n)).toBe(1001);
  });

  it('doubles survive a round trip at any magnitude', () => {
    for (const d of [0, 1, -1, 0.1, -1.7549, 1e-300, -3.3e-200, 12345.678, 2 ** -60, Math.PI]) {
      expect(toDouble(fromDouble(d, 1200), 1200)).toBe(d);
    }
  });

  it('sums of doubles are exact in fixed point', () => {
    const bits = 200;
    const n = fromDouble(1, bits) + fromDouble(1e-40, bits);
    expect(toDouble(n - fromDouble(1, bits), bits)).toBe(1e-40);
  });

  it('decimal strings round-trip and keep their digits', () => {
    const s = '-0.74364388703715100000000000000000000000000123';
    const bits = 220;
    const back = toDecimal(fromDecimal(s, bits), bits, decimals(s));
    // Truncation towards zero may lose the last digit.
    expect(back.slice(0, -1)).toBe(s.slice(0, -1));
    expect(toDecimal(fromDecimal('2.5', 64), 64)).toBe('2.5');
    expect(toDecimal(fromDecimal('-0.25', 64), 64)).toBe('-0.25');
    expect(fromDecimal('not a number', 64)).toBe(0n);
  });
});
