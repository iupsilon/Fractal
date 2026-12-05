/**
 * L-system curves: rewriting rules expanded into a turtle path, normalised into the unit
 * square (centre 0.5, 0.5). Expansion is depth-first with an explicit stack, so the full
 * rewritten string is never built in memory. '[' and ']' save and restore the turtle
 * (branching plants): the path then has breaks, stored as a NaN point.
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
  /** Similarity (Hausdorff) dimension of the limit curve, when known exactly. */
  dimension?: number;
  /** Initial heading in degrees (0 = right, 90 = up: plants grow upwards). */
  heading?: number;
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
  // --- Plants (Prusinkiewicz & Lindenmayer, The Algorithmic Beauty of Plants) ---------
  'Pianta': {
    axiom: 'X',
    rules: { X: 'F+[[X]-X]-F[-FX]+X', F: 'FF' },
    angle: 25,
    draw: 'F',
    heading: 75,
    maxDepth: 8,
    defaultDepth: 6,
    dimensionNote: 'Pianta ramificata: non è esattamente autosimile, quindi non c’è un valore teorico.',
  },
  'Albero binario': {
    axiom: 'X',
    rules: { X: 'F[+X][-X]FX', F: 'FF' },
    angle: 25.7,
    draw: 'F',
    heading: 90,
    maxDepth: 10,
    defaultDepth: 7,
    dimensionNote: 'Ogni ramo si biforca e prosegue: la chioma si infittisce a ogni livello.',
  },
  'Cespuglio': {
    axiom: 'F',
    rules: { F: 'FF+[+F-F-F]-[-F+F+F]' },
    angle: 22.5,
    draw: 'F',
    heading: 90,
    maxDepth: 5,
    defaultDepth: 4,
    dimensionNote: 'Cespuglio di Lindenmayer: rami che piegano a destra e a sinistra.',
  },
  'Erba': {
    axiom: 'F',
    rules: { F: 'F[+F]F[-F]F' },
    angle: 25.7,
    draw: 'F',
    heading: 90,
    maxDepth: 7,
    defaultDepth: 5,
    dimension: LOG(5) / LOG(3),
    dimensionNote: 'Ogni segmento diventa 5 segmenti in scala 1/3: log 5 / log 3 ≈ 1.465',
  },
  'Alga': {
    axiom: 'F',
    rules: { F: 'F[+F]F[-F][F]' },
    angle: 20,
    draw: 'F',
    heading: 90,
    maxDepth: 7,
    defaultDepth: 5,
    dimensionNote: '5 copie in scala 1/2 che si sovrappongono (log 5 / log 2 > 2): la chioma riempie zone del piano, D ≤ 2.',
  },
};

export const DEFAULT_CURVE = 'Hilbert';

/** Above this the drawing gets too slow for an interactive 2D canvas. */
export const MAX_SEGMENTS = 2_000_000;

/** Exact number of segments at a depth, by counting symbols through the rules. */
export function segmentCount(def: CurveDef, depth: number): number {
  return symbolCounts(def, depth).segs;
}

function symbolCounts(def: CurveDef, depth: number): { segs: number; pops: number } {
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
  return { segs, pops: counts.get(']') ?? 0 };
}

/** Deepest depth not above `wanted` whose segment count stays within MAX_SEGMENTS. */
export function clampDepth(def: CurveDef, wanted: number): number {
  let d = Math.max(0, Math.min(wanted, def.maxDepth));
  // Branch breaks take two path entries each: count them against the budget too.
  const cost = (depth: number) => {
    const { segs, pops } = symbolCounts(def, depth);
    return segs + 2 * pops;
  };
  while (d > 0 && cost(d) > MAX_SEGMENTS) d--;
  return d;
}

export interface CurvePath {
  /** x,y pairs in the unit square; points.length / 2 - 1 segments. A NaN point is a break. */
  points: Float32Array;
  /** Branching depth of each point (plants), for colour and thickness; absent for curves. */
  levels?: Uint8Array;
  maxLevel: number;
  /** Segments actually drawn (`segments` also counts the jumps at branch breaks). */
  drawn: number;
  segments: number;
  /** Length of one segment in normalised units. */
  segmentLength: number;
}

let cache: { key: string; path: CurvePath } | null = null;

export function buildCurve(name: string, depth: number): CurvePath {
  const def = CURVE_DEFS[name] ?? CURVE_DEFS[DEFAULT_CURVE];
  const key = `${name}@${depth}`;
  if (cache?.key === key) return cache.path;

  const { segs, pops } = symbolCounts(def, depth);
  // Every ']' adds a break (NaN) and the restored position.
  const size = segs + 1 + 2 * pops;
  const raw = new Float64Array(size * 2);
  const branching = pops > 0;
  const lv = branching ? new Uint8Array(size) : undefined;
  const turn = (def.angle * Math.PI) / 180;
  let x = 0;
  let y = 0;
  let a = ((def.heading ?? 0) * Math.PI) / 180;
  let level = 0;
  let maxLevel = 0;
  const saved: [number, number, number][] = [];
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
      if (lv) lv[n] = level;
      n++;
    } else if (ch === '[') {
      saved.push([x, y, a]);
      level = Math.min(255, level + 1);
      maxLevel = Math.max(maxLevel, level);
    } else if (ch === ']') {
      const s = saved.pop();
      if (!s) continue;
      [x, y, a] = s;
      level = Math.max(0, level - 1);
      raw[2 * n] = NaN;
      raw[2 * n + 1] = NaN;
      n++;
      raw[2 * n] = x;
      raw[2 * n + 1] = y;
      if (lv) lv[n] = level;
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
    if (Number.isNaN(raw[2 * i])) continue;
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

  const path: CurvePath = { points, levels: lv?.subarray(0, n), maxLevel, drawn: segs, segments: n - 1, segmentLength: k };
  cache = { key, path };
  return path;
}
