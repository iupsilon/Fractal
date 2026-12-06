import { describe, expect, it } from 'vitest';
import { HISTOGRAM, HIST_BINS, buildCdf, histKey, probeSize, probeTiles, usesHistogram } from '../src/histogram';
import { FRACTAL_TYPES, createDefaultParams, type Params } from '../src/params';

const params = (patch: Partial<Params>): Params => Object.assign(createDefaultParams(), { colorMode: HISTOGRAM }, patch);

/** Probe pixels: escaped with x, or not escaped. */
function pixels(xs: (number | null)[]): Uint8Array {
  const px = new Uint8Array(xs.length * 4);
  xs.forEach((x, i) => {
    if (x === null) return;
    const v = Math.round(x * 65535);
    px.set([v >> 8, v & 255, 255, 255], 4 * i);
  });
  return px;
}

describe('histogram colouring', () => {
  it('the CDF is monotonic, in [0, 1], and ignores points that did not escape', () => {
    const cdf = buildCdf(pixels([0.1, 0.1, 0.5, null, 0.9, null]))!;
    expect(cdf.length).toBe(HIST_BINS);
    for (let i = 1; i < HIST_BINS; i++) expect(cdf[i]).toBeGreaterThanOrEqual(cdf[i - 1]);
    expect(cdf[0]).toBe(0);
    expect(cdf[HIST_BINS - 1]).toBe(1);
    // Half of the four escaped points lie below 0.5's bin, the bin itself counts half.
    expect(cdf[Math.floor(0.5 * HIST_BINS)]).toBeCloseTo(0.5 + 0.125, 6);
  });

  it('no CDF when nothing escaped', () => {
    expect(buildCdf(pixels([null, null]))).toBeNull();
  });

  it('the key ignores colours and output size, not the view', () => {
    const a = params({});
    expect(histKey(params({ palA: [0.1, 0.2, 0.3], colorOffset: 0.4, cycleSpeed: 0.5, samples: 4, exportScale: 4 }))).toBe(histKey(a));
    expect(histKey(params({ scale: 0.5 }))).not.toBe(histKey(a));
    expect(histKey(params({ juliaCx: 0.3, julia: true }))).not.toBe(histKey(params({ julia: true })));
    // Iterations count through effectiveIter.
    expect(histKey(params({ maxIter: 900 }))).not.toBe(histKey(a));
  });

  it('only escape-time types use it, and a cached view needs no probe', () => {
    expect(usesHistogram(params({ type: FRACTAL_TYPES.Newton }))).toBe(false);
    expect(usesHistogram(params({ type: FRACTAL_TYPES.Lyapunov }))).toBe(false);
    expect(usesHistogram(params({ colorMode: 0 }))).toBe(false);
    const p = params({});
    const tiles = probeTiles(p, 1280, 720, () => false);
    expect(tiles.length).toBeGreaterThan(0);
    expect(tiles.every((t) => t.probe && t.samples === 1)).toBe(true);
    expect(tiles.filter((t) => t.probeLast).length).toBe(1);
    expect(tiles[tiles.length - 1].probeLast).toBe(true);
    const [pw, ph] = probeSize(1280, 720);
    expect(tiles.reduce((s, t) => s + t.w * t.h, 0)).toBe(pw * ph);
    expect(probeTiles(p, 1280, 720, () => true)).toEqual([]);
  });
});
