export type Vec3 = [number, number, number];

// Values are the shader's u_type / u_colorMode ints (see fractal.frag.glsl).
export const FRACTAL_TYPES = {
  Mandelbrot: 0,
  'Burning Ship': 1,
  Tricorn: 2,
  Newton: 3,
  Celtic: 4,
  Buffalo: 5,
  Perpendicolare: 6,
  Phoenix: 7,
  'Lambda (logistica)': 8,
  'Magnet I': 9,
  'Magnet II': 10,
  Halley: 11,
} as const;

export const COLOR_MODES = {
  'Smooth (iterazioni)': 0,
  'Orbit trap: punto': 1,
  'Orbit trap: croce': 2,
  'Stripe average': 3,
} as const;

export const NEWTON = FRACTAL_TYPES.Newton;
export const HALLEY = FRACTAL_TYPES.Halley;
/** Root-finding methods on z^d − 1 (basins of attraction, not escape time). */
export const isRootFinding = (type: number) => type === NEWTON || type === HALLEY;
export const isMagnet = (type: number) => type === FRACTAL_TYPES['Magnet I'] || type === FRACTAL_TYPES['Magnet II'];
/** The shader tracks the orbit derivative (3D light, filament edges): escape-time types except Magnet. */
export const shades3d = (p: Pick<Params, 'type' | 'light' | 'edges'>) =>
  (p.light > 0 || p.edges > 0) && !isRootFinding(p.type) && !isMagnet(p.type);
export const PHOENIX = FRACTAL_TYPES.Phoenix;
export const LAMBDA = FRACTAL_TYPES['Lambda (logistica)'];

/** Types whose formula is fixed at degree 2 (the shader ignores u_power for them). */
const FIXED_DEGREE: readonly number[] = [
  FRACTAL_TYPES.Perpendicolare,
  PHOENIX,
  LAMBDA,
  FRACTAL_TYPES['Magnet I'],
  FRACTAL_TYPES['Magnet II'],
];
export const hasPower = (type: number) => !FIXED_DEGREE.includes(type);

/** Top-level engine: GPU escape-time/Newton shader, or L-system curves drawn on a 2D canvas. */
export const FAMILIES = {
  'Piano complesso': 0,
  'Curve (L-system)': 1,
} as const;
export const COMPLEX = FAMILIES['Piano complesso'];
export const CURVES = FAMILIES['Curve (L-system)'];

export interface Params {
  family: number;
  // complex-plane fractal
  type: number;
  julia: boolean;
  juliaCx: number;
  juliaCy: number;
  power: number;
  maxIter: number;
  bailout: number;
  relax: number;
  /** Phoenix: weight p of the previous term, z' = z² + c + p·z₋₁. */
  phoenixPx: number;
  phoenixPy: number;
  // L-system curve (see curves.ts)
  curve: string;
  curveDepth: number;
  lineWidth: number; // fraction of the segment length
  glow: boolean;
  buildSeconds: number; // 0 = draw at once
  /** Iterations grow with zoom (see deep.ts effectiveIter). */
  autoIter: boolean;
  // view: centre = centerX + centerXLo (double-double, for deep zoom)
  centerX: number;
  centerY: number;
  centerXLo: number;
  centerYLo: number;
  scale: number;
  rotation: number; // degrees
  samples: number;
  resolutionScale: number;
  // colour
  colorMode: number;
  trapX: number;
  trapY: number;
  stripeDensity: number;
  palA: Vec3;
  palB: Vec3;
  palC: Vec3;
  palD: Vec3;
  colorFreq: number;
  colorOffset: number;
  cycleSpeed: number;
  interior: Vec3;
  // 3D look (escape-time): lighting from the orbit derivative, filament edges, kaleidoscope
  light: number; // 0 = flat … 1 = full
  lightAngle: number; // degrees, direction the light comes from
  lightElevation: number; // degrees above the screen
  relief: number;
  gloss: number;
  edges: number;
  kaleido: number; // mirror wedges around the centre, 1 = off
  // export
  exportScale: number;
}

/** Below this the plain float32 shader pixelates (deep zoom goes further, see deep.ts). */
export const MIN_SCALE = 2e-5;
/** Absolute floor, reached only with perturbation (deep.ts DEEP_MIN_SCALE). */
export const MIN_SCALE_DEEP = 1e-28;
export const MAX_SCALE = 20;

type View = { centerX: number; centerY: number; centerXLo: number; centerYLo: number; scale: number };

export function defaultView(p: Pick<Params, 'family' | 'type' | 'julia'>): View {
  const v = (centerX: number, centerY: number, scale: number): View => ({ centerX, centerY, centerXLo: 0, centerYLo: 0, scale });
  if (p.family === CURVES) return v(0.5, 0.5, 0.62);
  if (p.type === LAMBDA) return p.julia ? v(0.5, 0, 1.2) : v(1, 0, 3.2);
  if (isMagnet(p.type)) return p.julia ? v(1, 0, 2.5) : v(1.4, 0, 2.6);
  if (p.julia || isRootFinding(p.type)) return v(0, 0, 1.6);
  if (p.type === FRACTAL_TYPES.Phoenix) return v(-0.3, 0, 1.4);
  if (p.type === FRACTAL_TYPES.Celtic) return v(-0.5, 0, 1.4);
  if (p.type === FRACTAL_TYPES.Buffalo) return v(-0.5, 0.3, 2);
  if (p.type === FRACTAL_TYPES.Perpendicolare) return v(-0.6, 0, 1.4);
  if (p.type === FRACTAL_TYPES['Burning Ship']) return v(-0.35, 0.35, 1.6);
  if (p.type === FRACTAL_TYPES.Tricorn) return v(-0.3, 0, 1.5);
  return v(-0.6, 0, 1.3);
}

export function createDefaultParams(): Params {
  return {
    family: COMPLEX,
    type: FRACTAL_TYPES.Mandelbrot,
    julia: false,
    juliaCx: -0.8,
    juliaCy: 0.156,
    power: 2,
    maxIter: 500,
    bailout: 256,
    relax: 1,
    phoenixPx: -0.5,
    phoenixPy: 0,
    autoIter: true,
    curve: 'Hilbert',
    curveDepth: 6,
    lineWidth: 0.35,
    glow: true,
    buildSeconds: 4,
    ...defaultView({ family: COMPLEX, type: FRACTAL_TYPES.Mandelbrot, julia: false }),
    rotation: 0,
    samples: 2,
    resolutionScale: 1,
    colorMode: COLOR_MODES['Smooth (iterazioni)'],
    trapX: 0,
    trapY: 0,
    stripeDensity: 5,
    palA: [0.5, 0.5, 0.5],
    palB: [0.5, 0.5, 0.5],
    palC: [1, 1, 1],
    palD: [0, 0.33, 0.67],
    colorFreq: 0.8,
    colorOffset: 0,
    cycleSpeed: 0,
    interior: [0, 0, 0],
    light: 0,
    lightAngle: 135,
    lightElevation: 40,
    relief: 1,
    gloss: 0.5,
    edges: 0,
    kaleido: 1,
    exportScale: 2,
  };
}

/**
 * Copies saved values into the live params object, then clamps everything into valid
 * ranges (saved data may be stale or hand-edited: a huge maxIter would hang the GPU).
 * Arrays are written in place because GUI controllers keep references to them.
 */
export function restoreParams(dst: Params, src: Partial<Params>): void {
  const d = dst as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(src)) {
    if (!(key in d) || value === undefined) continue;
    const cur = d[key];
    if (Array.isArray(cur)) {
      if (Array.isArray(value) && value.length === cur.length && value.every((v) => Number.isFinite(v))) {
        cur.splice(0, cur.length, ...(value as number[]));
      }
    } else if (typeof cur === typeof value && (typeof value !== 'number' || Number.isFinite(value))) {
      d[key] = value;
    }
  }
  // Data saved before the double-double centre existed: a stale low part would shift the view.
  if ('centerX' in src && !('centerXLo' in src)) dst.centerXLo = 0;
  if ('centerY' in src && !('centerYLo' in src)) dst.centerYLo = 0;
  sanitizeParams(dst);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const oneOf = <T>(v: T, allowed: readonly T[], fallback: T) => (allowed.includes(v) ? v : fallback);

export function sanitizeParams(p: Params): void {
  const def = createDefaultParams();
  p.family = oneOf(p.family, Object.values(FAMILIES), def.family);
  p.type = oneOf(p.type, Object.values(FRACTAL_TYPES), def.type);
  p.colorMode = oneOf(p.colorMode, Object.values(COLOR_MODES), def.colorMode);
  p.power = clamp(p.power, 1.5, 8);
  p.maxIter = Math.round(clamp(p.maxIter, 16, 5000));
  p.bailout = clamp(p.bailout, 2, 1000);
  p.relax = clamp(p.relax, 0.1, 2);
  p.phoenixPx = clamp(p.phoenixPx, -2, 2);
  p.phoenixPy = clamp(p.phoenixPy, -2, 2);
  p.curveDepth = Math.round(clamp(p.curveDepth, 0, 16));
  p.lineWidth = clamp(p.lineWidth, 0.02, 1);
  p.buildSeconds = clamp(p.buildSeconds, 0, 30);
  p.scale = clamp(p.scale, MIN_SCALE_DEEP, MAX_SCALE);
  p.rotation = clamp(p.rotation, -180, 180);
  p.samples = oneOf(p.samples, [1, 2, 3, 4], def.samples);
  p.resolutionScale = clamp(p.resolutionScale, 0.25, 2);
  p.exportScale = oneOf(p.exportScale, [1, 2, 4], def.exportScale);
  p.colorFreq = clamp(p.colorFreq, 0.05, 4);
  p.colorOffset = clamp(p.colorOffset, 0, 1);
  p.cycleSpeed = clamp(p.cycleSpeed, -1, 1);
  p.stripeDensity = clamp(p.stripeDensity, 1, 20);
  p.light = clamp(p.light, 0, 1);
  p.lightAngle = clamp(p.lightAngle, 0, 360);
  p.lightElevation = clamp(p.lightElevation, 5, 85);
  p.relief = clamp(p.relief, 0.1, 4);
  p.gloss = clamp(p.gloss, 0, 1.5);
  p.edges = clamp(p.edges, 0, 1);
  p.kaleido = Math.round(clamp(p.kaleido, 1, 16));
  if (!Number.isFinite(p.centerXLo)) p.centerXLo = 0;
  if (!Number.isFinite(p.centerYLo)) p.centerYLo = 0;
}

/** Famous Mandelbrot locations (power 2). */
export const PLACES: Record<string, { centerX: number; centerY: number; scale: number }> = {
  'Spirale profonda (×10¹⁴)': { centerX: -0.743643887037151, centerY: 0.13182590420533, scale: 1e-13 },
  'Valle dei cavallucci marini': { centerX: -0.7453, centerY: 0.1127, scale: 0.012 },
  'Spirale profonda': { centerX: -0.7436447, centerY: 0.1318252, scale: 0.0006 },
  'Valle degli elefanti': { centerX: 0.2818, centerY: 0.0108, scale: 0.018 },
  'Mini-Mandelbrot sull’antenna': { centerX: -1.7549, centerY: 0, scale: 0.03 },
  'Tripla spirale': { centerX: -0.0881, centerY: 0.6555, scale: 0.012 },
};

/** Relative GPU cost of a full-quality frame (1 = defaults at 1280×960). */
export function relativeCost(p: Params, pixels: number, iterations: number): number {
  if (p.family === CURVES) return 0;
  return (pixels * p.samples * p.samples * iterations * (isRootFinding(p.type) ? 3 : isMagnet(p.type) ? 2 : 1) * (shades3d(p) ? 1.4 : 1)) / (1280 * 960 * 4 * 500);
}
