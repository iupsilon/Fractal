/**
 * L-system curves: rewriting rules expanded into a turtle path, normalised into the unit
 * square (centre 0.5, 0.5). Expansion is depth-first with an explicit stack, so the full
 * rewritten string is never built in memory.
 */

export interface CurveDef {
  axiom: string;
  rules: Record<string, string>;
  /** Turn angle in degrees for '+' and '-'. */
  angle: number;
  /** Symbols that draw a segment forward. */
  draw: string;
  maxDepth: number;
  defaultDepth: number;
  /** Similarity (Hausdorff) dimension of the limit curve. */
  dimension: number;
  /** How the dimension is obtained, shown in the dimension panel. */
  dimensionNote: string;
}

const LOG = Math.log;

export const CURVE_DEFS: Record<string, CurveDef> = {
  Hilbert: {
    axiom: 'A',
    rules: { A: '+BF-AFA-FB+', B: '-AF+BFB+FA-' },
    angle: 90,
    draw: 'F',
    maxDepth: 10,
    defaultDepth: 6,
    dimension: 2,
    dimensionNote: '4 copie in scala 1/2: log 4 / log 2 = 2 (riempie il quadrato)',
  },
  Peano: {
    axiom: 'X',
    rules: { X: 'XFYFX+F+YFXFY-F-XFYFX', Y: 'YFXFY-F-XFYFX+F+YFXFY' },
    angle: 90,
    draw: 'F',
    maxDepth: 6,
    defaultDepth: 3,
    dimension: 2,
    dimensionNote: '9 copie in scala 1/3: log 9 / log 3 = 2 (riempie il quadrato)',
  },
  Moore: {
    axiom: 'LFL+F+LFL',
    rules: { L: '-RF+LFL+FR-', R: '+LF-RFR-FL+' },
    angle: 90,
    draw: 'F',
    maxDepth: 9,
    defaultDepth: 5,
    dimension: 2,
    dimensionNote: 'Versione chiusa della curva di Hilbert: log 4 / log 2 = 2',
  },
  'Sierpiński (quadrata)': {
    axiom: 'F+XF+F+XF',
    rules: { X: 'XF-F+F-XF+F+XF-F+F-X' },
    angle: 90,
    draw: 'F',
    maxDepth: 8,
    defaultDepth: 4,
    dimension: 2,
    dimensionNote: 'Curva chiusa che riempie il quadrato: dimensione 2',
  },
  'Gosper (flowsnake)': {
    axiom: 'A',
    rules: { A: 'A-B--B+A++AA+B-', B: '+A-BB--B-A++A+B' },
    angle: 60,
    draw: 'AB',
    maxDepth: 7,
    defaultDepth: 4,
    dimension: 2,
    dimensionNote: '7 copie in scala 1/√7: log 7 / log √7 = 2 (il bordo ha D ≈ 1.1292)',
  },
  'Drago di Heighway': {
    axiom: 'FX',
    rules: { X: 'X+YF+', Y: '-FX-Y' },
    angle: 90,
    draw: 'F',
    maxDepth: 18,
    defaultDepth: 12,
    dimension: 2,
    dimensionNote: '2 copie in scala 1/√2: log 2 / log √2 = 2 (il bordo ha D ≈ 1.5236)',
  },
  'Lévy C': {
    axiom: 'F',
    rules: { F: '+F--F+' },
    angle: 45,
    draw: 'F',
    maxDepth: 18,
    defaultDepth: 12,
    dimension: 2,
    dimensionNote: '2 copie in scala 1/√2: log 2 / log √2 = 2',
  },
  'Punta di Sierpiński': {
    axiom: 'A',
    rules: { A: 'B-A-B', B: 'A+B+A' },
    angle: 60,
    draw: 'AB',
    maxDepth: 11,
    defaultDepth: 7,
    dimension: LOG(3) / LOG(2),
    dimensionNote: '3 copie in scala 1/2: log 3 / log 2 ≈ 1.585 (triangolo di Sierpiński)',
  },
  'Fiocco di Koch': {
    axiom: 'F--F--F',
    rules: { F: 'F+F--F+F' },
    angle: 60,
    draw: 'F',
    maxDepth: 8,
    defaultDepth: 4,
    dimension: LOG(4) / LOG(3),
    dimensionNote: '4 copie in scala 1/3: log 4 / log 3 ≈ 1.2619',
  },
  'Isola di Minkowski': {
    axiom: 'F+F+F+F',
    rules: { F: 'F+F-F-FF+F+F-F' },
    angle: 90,
    draw: 'F',
    maxDepth: 5,
    defaultDepth: 3,
    dimension: LOG(8) / LOG(4),
    dimensionNote: '8 copie in scala 1/4: log 8 / log 4 = 1.5',
  },
};

export const DEFAULT_CURVE = 'Hilbert';

/** Above this the drawing gets too slow for an interactive 2D canvas. */
export const MAX_SEGMENTS = 2_000_000;

/** Exact number of segments at a depth, by counting symbols through the rules. */
export function segmentCount(def: CurveDef, depth: number): number {
  let counts = new Map<string, number>();
  for (const ch of def.axiom) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  for (let d = 0; d < depth; d++) {
    const next = new Map<string, number>();
    for (const [ch, n] of counts) {
      const rule = def.rules[ch] ?? ch;
      for (const r of rule) next.set(r, (next.get(r) ?? 0) + n);
    }
    counts = next;
  }
  let segs = 0;
  for (const ch of def.draw) segs += counts.get(ch) ?? 0;
  return segs;
}

/** Deepest depth not above `wanted` whose segment count stays within MAX_SEGMENTS. */
export function clampDepth(def: CurveDef, wanted: number): number {
  let d = Math.max(0, Math.min(wanted, def.maxDepth));
  while (d > 0 && segmentCount(def, d) > MAX_SEGMENTS) d--;
  return d;
}

export interface CurvePath {
  /** x,y pairs in the unit square; points.length / 2 - 1 segments. */
  points: Float32Array;
  segments: number;
  /** Length of one segment in normalised units. */
  segmentLength: number;
}

let cache: { key: string; path: CurvePath } | null = null;

export function buildCurve(name: string, depth: number): CurvePath {
  const def = CURVE_DEFS[name] ?? CURVE_DEFS[DEFAULT_CURVE];
  const key = `${name}@${depth}`;
  if (cache?.key === key) return cache.path;

  const segs = segmentCount(def, depth);
  const raw = new Float64Array((segs + 1) * 2);
  const turn = (def.angle * Math.PI) / 180;
  let x = 0;
  let y = 0;
  let a = 0;
  let n = 1; // raw[0..1] = origin

  const stack: { s: string; i: number; d: number }[] = [{ s: def.axiom, i: 0, d: depth }];
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.i >= top.s.length) {
      stack.pop();
      continue;
    }
    const ch = top.s[top.i++];
    const rule = def.rules[ch];
    if (top.d > 0 && rule !== undefined) {
      stack.push({ s: rule, i: 0, d: top.d - 1 });
    } else if (def.draw.includes(ch)) {
      x += Math.cos(a);
      y += Math.sin(a);
      raw[2 * n] = x;
      raw[2 * n + 1] = y;
      n++;
    } else if (ch === '+') {
      a += turn;
    } else if (ch === '-') {
      a -= turn;
    }
  }

  // Normalise: fit the bounding box into the unit square, centred.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, raw[2 * i]);
    maxX = Math.max(maxX, raw[2 * i]);
    minY = Math.min(minY, raw[2 * i + 1]);
    maxY = Math.max(maxY, raw[2 * i + 1]);
  }
  const k = 1 / Math.max(maxX - minX, maxY - minY, 1e-9);
  const ox = 0.5 - ((minX + maxX) / 2) * k;
  const oy = 0.5 - ((minY + maxY) / 2) * k;
  const points = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    points[2 * i] = raw[2 * i] * k + ox;
    points[2 * i + 1] = raw[2 * i + 1] * k + oy;
  }

  const path: CurvePath = { points, segments: n - 1, segmentLength: k };
  cache = { key, path };
  return path;
}
