/**
 * Arbitrary-precision fixed point for zooms beyond double-double: a value is n / 2^bits with
 * n a BigInt. Used for the view centre (params.centerXBig/centerYBig, as decimal strings) and
 * for reference orbits below EXT_SCALE.
 */

/** Number of bits of |n|. */
export function bitLength(n: bigint): number {
  if (n < 0n) n = -n;
  if (n === 0n) return 0;
  const s = n.toString(16);
  return (s.length - 1) * 4 + (32 - Math.clz32(parseInt(s[0], 16)));
}

/** 2^k as a double, for any k a double can hold (two factors avoid overflow in between). */
export function pow2(k: number): number {
  const h = Math.trunc(k / 2);
  return 2 ** h * 2 ** (k - h);
}

/** x · 2^k without overflow or underflow in between (k may be far outside ±1023). */
export function scale2(x: number, k: number): number {
  while (k > 1000) {
    x *= 2 ** 1000;
    k -= 1000;
  }
  while (k < -1000) {
    x *= 2 ** -1000;
    k += 1000;
  }
  return x * 2 ** k;
}

/** The double d as n / 2^bits (exact when bits reaches d's last bit, else truncated). */
export function fromDouble(d: number, bits: number): bigint {
  if (d === 0 || !Number.isFinite(d)) return 0n;
  // d = m · 2^e with m an integer: scaling by a power of two is exact.
  let e = Math.floor(Math.log2(Math.abs(d))) - 52;
  let m = scale2(d, -e);
  while (!Number.isInteger(m)) {
    e--;
    m *= 2;
  }
  const n = BigInt(m);
  const shift = e + bits;
  return shift >= 0 ? n << BigInt(shift) : n >> BigInt(-shift);
}

/** n / 2^bits as the nearest double (to within an ulp). */
export function toDouble(n: bigint, bits: number): number {
  if (n === 0n) return 0;
  const shift = bitLength(n) - 60;
  if (shift <= 0) return scale2(Number(n), -bits);
  return scale2(Number(n >> BigInt(shift)), shift - bits);
}

const LOG10_2 = Math.log10(2);

/** Decimal digits that keep a value of `bits` fractional bits. */
export const digitsFor = (bits: number) => Math.ceil(bits * LOG10_2) + 2;
/** Fractional bits that keep `digits` decimal digits. */
export const bitsForDigits = (digits: number) => Math.ceil(digits / LOG10_2) + 8;

/** n / 2^bits as a plain decimal string ("-0.1234…"), truncated to `digits` decimals. */
export function toDecimal(n: bigint, bits: number, digits = digitsFor(bits)): string {
  const neg = n < 0n;
  const a = neg ? -n : n;
  const B = BigInt(bits);
  const int = a >> B;
  const frac = ((a - (int << B)) * 10n ** BigInt(digits)) >> B;
  const f = frac.toString().padStart(digits, '0').replace(/0+$/, '');
  return `${neg ? '-' : ''}${int}${f ? `.${f}` : ''}`;
}

const DECIMAL = /^(-?)(\d+)(?:\.(\d*))?$/;

export const isDecimal = (s: string) => DECIMAL.test(s);

/** A decimal string as n / 2^bits (truncated); 0 when it does not parse. */
export function fromDecimal(s: string, bits: number): bigint {
  const m = DECIMAL.exec(s);
  if (!m) return 0n;
  const frac = m[3] ?? '';
  const n = (BigInt(m[2] + frac) << BigInt(bits)) / 10n ** BigInt(frac.length);
  return m[1] ? -n : n;
}

/** Decimal digits after the point (precision carried by the string). */
export const decimals = (s: string) => {
  const i = s.indexOf('.');
  return i < 0 ? 0 : s.length - i - 1;
};
