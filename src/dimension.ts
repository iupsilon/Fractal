/**
 * Box-counting dimension: cover the set with boxes of side ε and count N(ε).
 * D is the slope of log N(ε) against log(1/ε) over the range where the set looks self-similar.
 */

import { t } from './i18n';

export interface BoxPoint {
  /** log2(1/ε) */
  x: number;
  /** log2 N(ε) */
  y: number;
  /** Used for the fit (inside the self-similar range). */
  fit: boolean;
}

export interface DimensionResult {
  d: number;
  r2: number;
  points: BoxPoint[];
  intercept: number;
  method: string;
  theoretical?: number;
  note?: string;
}

export function fitLine(pts: BoxPoint[]): { slope: number; intercept: number; r2: number } {
  const f = pts.filter((p) => p.fit);
  const n = f.length;
  if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN };
  const mx = f.reduce((s, p) => s + p.x, 0) / n;
  const my = f.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of f) {
    sxx += (p.x - mx) ** 2;
    sxy += (p.x - mx) * (p.y - my);
    syy += (p.y - my) ** 2;
  }
  const slope = sxy / sxx;
  return { slope, intercept: my - slope * mx, r2: syy === 0 ? 1 : (sxy * sxy) / (sxx * syy) };
}

/**
 * Box counting on a binary pixel mask (1 = belongs to the set), boxes of 2^k pixels.
 * Uses an OR-pyramid, so every level costs one pass over the previous one.
 */
export function boxCountMask(mask: Uint8Array, w: number, h: number): BoxPoint[] {
  const pts: BoxPoint[] = [];
  let level = mask;
  let lw = w;
  let lh = h;
  const minSide = Math.min(w, h);
  for (let k = 0; 1 << k <= minSide / 4; k++) {
    let count = 0;
    for (let i = 0; i < lw * lh; i++) count += level[i];
    // ε as a fraction of the shorter side, so values are comparable across resolutions.
    if (count > 0) pts.push({ x: Math.log2(minSide / (1 << k)), y: Math.log2(count), fit: k >= 1 });
    const nw = Math.ceil(lw / 2);
    const nh = Math.ceil(lh / 2);
    const next = new Uint8Array(nw * nh);
    for (let y = 0; y < lh; y++) {
      for (let x = 0; x < lw; x++) {
        if (level[y * lw + x]) next[(y >> 1) * nw + (x >> 1)] = 1;
      }
    }
    level = next;
    lw = nw;
    lh = nh;
  }
  return pts;
}

/** Class byte of pixels outside the map's domain (shader class 0.75, Lyapunov): never boundary. */
const OUT_OF_DOMAIN = Math.round(0.75 * 255);

/** Pixels on the boundary between different classes (4-neighbourhood). */
export function boundaryMask(cls: Uint8Array, w: number, h: number): Uint8Array {
  const m = new Uint8Array(w * h);
  // Two pixels of different classes, neither outside the map's domain.
  const edge = (a: number, b: number) => a !== b && a !== OUT_OF_DOMAIN && b !== OUT_OF_DOMAIN;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const c = cls[i];
      const right = x + 1 < w && edge(c, cls[i + 1]);
      const down = y + 1 < h && edge(c, cls[i + w]);
      if (right || down) {
        m[i] = 1;
        if (right) m[i + 1] = 1;
        if (down) m[i + w] = 1;
      }
    }
  }
  return m;
}

/**
 * Box counting on a polyline in the unit square, sampling every segment densely enough
 * for each box size. Sizes below the segment length only see straight lines (slope → 1),
 * so they are plotted but left out of the fit. Occupied boxes go in a bitset (a Set of
 * millions of keys would block the tab for seconds); levels whose sampling would exceed
 * a fixed budget are skipped.
 */
export function boxCountPolyline(points: Float32Array, segmentLength: number): BoxPoint[] {
  const pts: BoxPoint[] = [];
  const n = points.length / 2;
  const kMax = Math.min(13, Math.ceil(Math.log2(1 / segmentLength)) + 2);
  const SAMPLE_BUDGET = 12_000_000;
  for (let k = 1; k <= kMax; k++) {
    const side = 1 << k;
    // ~2 samples per box along each segment.
    const perSeg = Math.max(1, Math.ceil((segmentLength * side) * 2));
    if (n * (perSeg + 1) > SAMPLE_BUDGET) break;
    const bits = new Uint32Array(Math.ceil((side * side) / 32));
    let count = 0;
    for (let i = 0; i + 1 < n; i++) {
      const x0 = points[2 * i] * side;
      const y0 = points[2 * i + 1] * side;
      const dx = points[2 * i + 2] * side - x0;
      const dy = points[2 * i + 3] * side - y0;
      if (Number.isNaN(dx) || Number.isNaN(dy)) continue; // break in a branching path
      for (let j = 0; j <= perSeg; j++) {
        const ix = Math.min(side - 1, Math.max(0, Math.floor(x0 + (dx * j) / perSeg)));
        const iy = Math.min(side - 1, Math.max(0, Math.floor(y0 + (dy * j) / perSeg)));
        const idx = iy * side + ix;
        const word = idx >>> 5;
        const bit = 1 << (idx & 31);
        if (!(bits[word] & bit)) {
          bits[word] |= bit;
          count++;
        }
      }
    }
    pts.push({ x: k, y: Math.log2(count), fit: 2 ** -k >= 2 * segmentLength });
  }
  return pts;
}

export function analyse(points: BoxPoint[], method: string, theoretical?: number, note?: string): DimensionResult {
  const { slope, intercept, r2 } = fitLine(points);
  return { d: slope, r2, intercept, points, method, theoretical, note };
}

/** Small log–log chart (SVG) of the box counts and the fitted line. */
export function plotSvg(res: DimensionResult): SVGSVGElement {
  const W = 280;
  const H = 150;
  const pad = { l: 34, r: 8, t: 8, b: 26 };
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', t('Grafico log-log del box-counting, pendenza {d}', { d: res.d.toFixed(3) }));
  const xs = res.points.map((p) => p.x);
  const ys = res.points.map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  const sx = (x: number) => pad.l + ((x - x0) / (x1 - x0 || 1)) * (W - pad.l - pad.r);
  const sy = (y: number) => H - pad.b - ((y - y0) / (y1 - y0 || 1)) * (H - pad.t - pad.b);
  const el = (name: string, attrs: Record<string, string | number>, text?: string) => {
    const e = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text) e.textContent = text;
    svg.append(e);
    return e;
  };
  el('line', { x1: pad.l, y1: H - pad.b, x2: W - pad.r, y2: H - pad.b, class: 'axis' });
  el('line', { x1: pad.l, y1: pad.t, x2: pad.l, y2: H - pad.b, class: 'axis' });
  el('text', { x: (W + pad.l) / 2, y: H - 6, class: 'label', 'text-anchor': 'middle' }, 'log₂(1/ε)');
  el('text', { x: 10, y: (H - pad.b) / 2, class: 'label', 'text-anchor': 'middle', transform: `rotate(-90 10 ${(H - pad.b) / 2})` }, 'log₂ N');
  if (Number.isFinite(res.d)) {
    const fit = res.points.filter((p) => p.fit);
    const fx0 = Math.min(...fit.map((p) => p.x));
    const fx1 = Math.max(...fit.map((p) => p.x));
    el('line', {
      x1: sx(fx0),
      y1: sy(res.intercept + res.d * fx0),
      x2: sx(fx1),
      y2: sy(res.intercept + res.d * fx1),
      class: 'fit',
    });
  }
  for (const p of res.points) el('circle', { cx: sx(p.x), cy: sy(p.y), r: 3, class: p.fit ? 'pt' : 'pt off' });
  return svg;
}
