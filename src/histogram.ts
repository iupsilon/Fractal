/**
 * Histogram colouring: the palette is spread by the distribution of escape counts in the view
 * instead of by their value, so every colour covers about the same area at any zoom. A small
 * probe render of the same view (shader u_nuOut: x = log(ν + 1) / log(maxIter + 1) per escaped
 * pixel) gives the counts; their cumulative distribution goes to the shader as a texture.
 *
 * The probe runs as the first tiles of a render job (`probeTiles`), through the pacer like any
 * other tile, into a target the renderer keeps; the last probe tile reads it back and builds
 * the CDF. CDFs are cached by `histKey`, which leaves out colours and output size: palette
 * changes, colour cycling and exports of the same view reuse the one of the view.
 */
import { effectiveIter } from './deep';
import { COLOR_MODES, COMPLEX, FRACTAL_TYPES, isRootFinding, type Params } from './params';
import type { Tile } from './scheduler';
import { tileSizeFor } from './scheduler';

/** Bins of the CDF texture (the shader's HIST_BINS). */
export const HIST_BINS = 1024;
/** Longest side of the probe image. */
const PROBE_SIDE = 192;

export const HISTOGRAM = COLOR_MODES['Smooth istogramma'];

/** Escape-time colouring by histogram (root finding and Lyapunov have their own colours). */
export function usesHistogram(p: Params): boolean {
  return p.family === COMPLEX && p.colorMode === HISTOGRAM && !isRootFinding(p.type) && p.type !== FRACTAL_TYPES.Lyapunov;
}

/** Params that do not change escape counts. */
const COLOUR_KEYS: readonly (keyof Params)[] = [
  'colorMode', 'trapX', 'trapY', 'stripeDensity', 'palA', 'palB', 'palC', 'palD', 'colorFreq', 'colorOffset',
  'cycleSpeed', 'interior', 'light', 'lightAngle', 'lightElevation', 'relief', 'gloss', 'edges',
  'samples', 'resolutionScale', 'exportScale', 'videoSpeed', 'maxIter', 'autoIter',
];

/** Identity of the escape counts of a view, at any output size. */
export function histKey(p: Params): string {
  const q: Record<string, unknown> = { ...p, iter: effectiveIter(p) };
  for (const k of COLOUR_KEYS) delete q[k];
  return JSON.stringify(q);
}

/** Probe image size for an image of w×h (same aspect, longest side PROBE_SIDE at most). */
export function probeSize(w: number, h: number): [number, number] {
  const k = Math.min(1, PROBE_SIDE / Math.max(w, h));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/**
 * Probe tiles for an image of w×h with params `p` (one sample, `probe` set, the last one also
 * `probeLast`); none when `p` needs no histogram or `cached` already has it.
 */
export function probeTiles(p: Params, w: number, h: number, cached: (key: string) => boolean): Tile[] {
  if (!usesHistogram(p) || cached(histKey(p))) return [];
  const [pw, ph] = probeSize(w, h);
  const size = tileSizeFor(p, 1);
  const tiles: Tile[] = [];
  for (let y = 0; y < ph; y += size) {
    for (let x = 0; x < pw; x += size) tiles.push({ x, y, w: Math.min(size, pw - x), h: Math.min(size, ph - y), samples: 1, probe: true });
  }
  tiles[tiles.length - 1].probeLast = true;
  return tiles;
}

/**
 * CDF of the probe pixels (RGBA: x in r·256 + g over 65535, b = 255 when escaped), sampled at
 * bin centres: entry i = share of escaped pixels below bin i plus half of bin i. Null when
 * nothing escaped (the shader then colours like smooth).
 */
export function buildCdf(px: Uint8Array): Float32Array | null {
  const counts = new Float64Array(HIST_BINS);
  let total = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 2] < 128) continue;
    const x = (px[i] * 256 + px[i + 1]) / 65535;
    counts[Math.min(HIST_BINS - 1, Math.floor(x * HIST_BINS))]++;
    total++;
  }
  if (total === 0) return null;
  const cdf = new Float32Array(HIST_BINS);
  let below = 0;
  for (let i = 0; i < HIST_BINS; i++) {
    cdf[i] = (below + counts[i] / 2) / total;
    below += counts[i];
  }
  return cdf;
}
