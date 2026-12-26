import { CURVE_DEFS, DEFAULT_CURVE } from './curves';
import { isDecimal } from './fixed';
import { ATTRACTORS, DEFAULT_ATTRACTOR } from './attractors';
import { BUDDHA_NAMES } from './buddhabrot';
import { DEFAULT_IFS, IFS_NAMES } from './ifs';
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
  'Ibrido alternato': 12,
  Gorgo: 13,
  'Seno (c·sin z)': 14,
  'Coseno (c·cos z)': 15,
  'Esponenziale (c·eᶻ)': 16,
  Lyapunov: 17,
  'Razionale (z² + c/z)': 18,
  Householder: 19,
} as const;

/** Letters of the Hybrid sequence → escape-time type used for that step. */
export const HYBRID_LETTERS: Record<string, number> = {
  M: FRACTAL_TYPES.Mandelbrot,
  B: FRACTAL_TYPES['Burning Ship'],
  T: FRACTAL_TYPES.Tricorn,
  C: FRACTAL_TYPES.Celtic,
  U: FRACTAL_TYPES.Buffalo,
  P: FRACTAL_TYPES.Perpendicolare,
};
export const HYBRID_MAX = 8;

/** The Hybrid sequence as shader type ids (unknown letters dropped, at least one step). */
export function hybridSequence(text: string): number[] {
  const seq = [...text.toUpperCase()].filter((ch) => ch in HYBRID_LETTERS).map((ch) => HYBRID_LETTERS[ch]);
  return seq.length ? seq.slice(0, HYBRID_MAX) : [FRACTAL_TYPES.Mandelbrot];
}

export const COLOR_MODES = {
  'Smooth (iterazioni)': 0,
  'Orbit trap: punto': 1,
  'Orbit trap: croce': 2,
  'Stripe average': 3,
  'Smooth istogramma': 4,
} as const;

export const NEWTON = FRACTAL_TYPES.Newton;
export const HALLEY = FRACTAL_TYPES.Halley;
/** Root-finding methods on z^d − 1 (basins of attraction, not escape time). */
export const isRootFinding = (type: number) => type === NEWTON || type === HALLEY || type === FRACTAL_TYPES.Householder;
export const isMagnet = (type: number) => type === FRACTAL_TYPES['Magnet I'] || type === FRACTAL_TYPES['Magnet II'];
/** The shader tracks the orbit derivative (3D light, filament edges): escape-time types except Magnet. */
export const shades3d = (p: Pick<Params, 'type' | 'light' | 'edges'>) =>
  (p.light > 0 || p.edges > 0) && !isRootFinding(p.type) && !isMagnet(p.type) && p.type !== FRACTAL_TYPES.Lyapunov;
export const PHOENIX = FRACTAL_TYPES.Phoenix;
export const LYAPUNOV = FRACTAL_TYPES.Lyapunov;
/** c·sin z, c·cos z, c·e^z: escape when |Im z| (Re z for e^z) passes a fixed threshold. */
export const isTranscendental = (type: number) => type >= FRACTAL_TYPES['Seno (c·sin z)'] && type <= FRACTAL_TYPES['Esponenziale (c·eᶻ)'];
/** Lyapunov letters: A and B pick which pixel coordinate drives each step of the logistic map. */
export const LYAP_MAX = 16;
/** The Lyapunov sequence with only A/B kept, at most LYAP_MAX letters (empty = AB). */
export const lyapSequence = (text: string) => [...text.toUpperCase()].filter((ch) => ch === 'A' || ch === 'B').slice(0, LYAP_MAX).join('') || 'AB';
export const LAMBDA = FRACTAL_TYPES['Lambda (logistica)'];

/** Types whose formula is fixed at degree 2 (the shader ignores u_power for them). */
const FIXED_DEGREE: readonly number[] = [
  FRACTAL_TYPES.Perpendicolare,
  PHOENIX,
  LAMBDA,
  FRACTAL_TYPES['Magnet I'],
  FRACTAL_TYPES['Magnet II'],
  FRACTAL_TYPES['Seno (c·sin z)'],
  FRACTAL_TYPES['Coseno (c·cos z)'],
  FRACTAL_TYPES['Esponenziale (c·eᶻ)'],
  FRACTAL_TYPES.Lyapunov,
];
export const hasPower = (type: number) => !FIXED_DEGREE.includes(type);

/** Top-level engine: GPU escape-time/Newton shader, or L-system curves drawn on a 2D canvas. */
export const FAMILIES = {
  'Piano complesso': 0,
  'Curve (L-system)': 1,
  'Natura (IFS)': 2,
  'Orbite e attrattori': 3,
  'Frattali 3D': 4,
  'Automi cellulari': 5,
  'Tassellature e geometrie': 6,
  'Rumore frattale': 7,
  'Crescita (DLA/Eden)': 8,
} as const;
export const COMPLEX = FAMILIES['Piano complesso'];
export const CURVES = FAMILIES['Curve (L-system)'];
export const NATURE = FAMILIES['Natura (IFS)'];
export const ORBITS = FAMILIES['Orbite e attrattori'];
export const THREE_D = FAMILIES['Frattali 3D'];
export const AUTOMATA = FAMILIES['Automi cellulari'];
export const TILINGS = FAMILIES['Tassellature e geometrie'];
export const NOISE = FAMILIES['Rumore frattale'];
export const DLA = FAMILIES['Crescita (DLA/Eden)'];
/** Families drawn as a density of points on the 2D canvas (see density.ts). */
export const isDensity = (family: number) => family === NATURE || family === ORBITS;
/** Families rendered by the 2D canvas jobs (automata, tilings, noise, growth). */
export const isCanvasFamily = (family: number) => family === AUTOMATA || family === TILINGS || family === NOISE || family === DLA;

// Shape / preset names of the new families (labels are i18n keys as well).
export const SHAPES_3D = ['Mandelbulb', 'Mandelbox', 'Menger', 'Julia dei quaternioni'] as const;
export const AUTOMATA_NAMES = [
  'Regola 30',
  'Regola 90',
  'Regola 110',
  'Regola 45',
  'Regola 60',
  'Regola 150',
  'Regola 22',
  'Regola 126',
  'Regola personalizzata',
  'Gioco della vita',
  'HighLife',
] as const;
export const TILING_NAMES = ['Penrose P3', 'Apollonio', 'Iperbolica {7,3}', 'Iperbolica {5,4}', 'Iperbolica {8,3}'] as const;
export const NOISE_MODES = ['Nuvole (fBm)', 'Montagne (ridged)', 'Turbolenza', 'Dominio deformato', 'Vene di legno'] as const;
export const GROWTH_NAMES = ['DLA', 'Eden'] as const;
export const ORBIT_NAMES = [...Object.keys(ATTRACTORS), ...BUDDHA_NAMES];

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
  /** Hybrid: sequence of letters (see HYBRID_LETTERS), one per step, repeated. */
  hybrid: string;
  /** Vortex: rotation of z per unit of |z|, in radians. */
  twist: number;
  /** Lyapunov: sequence of A/B, one letter per step of the logistic map, repeated. */
  lyapSeq: string;
  /** Julia that breathes: c moves on a circle of this radius around (juliaCx, juliaCy). */
  breathe: boolean;
  breatheRadius: number;
  breatheSpeed: number; // turns per second
  // L-system curve (see curves.ts)
  curve: string;
  curveDepth: number;
  lineWidth: number; // fraction of the segment length
  glow: boolean;
  buildSeconds: number; // 0 = draw at once
  // iterated function system (see ifs.ts)
  ifs: string;
  ifsQuality: number; // chaos-game points per pixel
  ifsGamma: number; // brightness curve of the density
  orbitQuality: number; // the same two for the orbits family (the Buddhabrot wants other values)
  orbitGamma: number;
  flameSeed: number; // seed of the generated flame (ifs = FLAME_RANDOM)
  // orbits family: strange attractor or Buddhabrot (see attractors.ts, buddhabrot.ts)
  attractor: string;
  // 3D raymarched fractal (see fractal3d.ts)
  shape3d: string;
  shapeScale: number; // Mandelbox scale / free shape parameter
  shapeIter: number; // iterations of the distance estimator
  detail3d: number; // raymarch steps
  pitch: number; // camera elevation, degrees
  quatCx: number;
  quatCy: number;
  quatCz: number;
  quatCw: number;
  // cellular automata
  automaton: string;
  caRule: number; // custom elementary rule (0…255)
  caSteps: number; // generations for Life/Eden-style automata
  caDensity: number; // initial live-cell probability
  // tilings and geometry
  tiling: string;
  tilingDepth: number;
  // fractal noise
  noiseMode: string;
  noiseOctaves: number;
  noiseFrequency: number;
  noiseLacunarity: number;
  noiseGain: number;
  noiseWarp: number;
  // growth models
  growth: string;
  growthParticles: number;
  patternSeed: number;
  attrA: number;
  attrB: number;
  attrC: number;
  attrD: number;
  buddhaIter: number; // longest orbit followed
  buddhaMin: number; // shortest orbit drawn
  /** Iterations grow with zoom (see deep.ts effectiveIter). */
  autoIter: boolean;
  // view: centre = centerX + centerXLo (double-double, for deep zoom)
  centerX: number;
  centerY: number;
  centerXLo: number;
  centerYLo: number;
  /**
   * Exact centre beyond double-double (deep.ts EXT_SCALE), as decimal strings; '' when unused.
   * Valid only while centerX/centerXLo still equal its rounding (deep.ts bigCenter): setting
   * the double-double centre directly (places, typing, restore) silently retires it.
   */
  centerXBig: string;
  centerYBig: string;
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
  /** Zoom video: doublings of the zoom per second. */
  videoSpeed: number;
}

/** Below this the plain float32 shader pixelates (deep zoom goes further, see deep.ts). */
export const MIN_SCALE = 2e-5;
/** Absolute floor, reached only with perturbation (deep.ts DEEP_MIN_SCALE). */
export const MIN_SCALE_DEEP = 1e-300;
export const MAX_SCALE = 20;
/** Camera distance limits of the raymarched 3D family. */
export const MIN_SCALE_3D = 0.25;
export const MAX_SCALE_3D = 8;

type View = { centerX: number; centerY: number; centerXLo: number; centerYLo: number; centerXBig: string; centerYBig: string; scale: number };

export function defaultView(p: Pick<Params, 'family' | 'type' | 'julia'>): View {
  const v = (centerX: number, centerY: number, scale: number): View => ({ centerX, centerY, centerXLo: 0, centerYLo: 0, centerXBig: '', centerYBig: '', scale });
  if (p.family === THREE_D) return v(0, 0, 1);
  if (p.family !== COMPLEX) return v(0.5, 0.5, 0.62);
  // Lyapunov: the plane of the two growth rates a, b of the logistic map, both in (0, 4].
  if (p.type === LYAPUNOV) return v(3, 3, 1);
  if (isTranscendental(p.type)) return v(0, 0, p.julia ? 3 : 3.5);
  if (p.type === LAMBDA) return p.julia ? v(0.5, 0, 1.2) : v(1, 0, 3.2);
  if (isMagnet(p.type)) return p.julia ? v(1, 0, 2.5) : v(1.4, 0, 2.6);
  if (p.julia || isRootFinding(p.type)) return v(0, 0, 1.6);
  if (p.type === FRACTAL_TYPES['Razionale (z² + c/z)']) return p.julia ? v(0, 0, 1.6) : v(-0.4, 0, 2.0);
  if (p.type === FRACTAL_TYPES.Phoenix) return v(-0.3, 0, 1.4);
  if (p.type === FRACTAL_TYPES['Ibrido alternato'] || p.type === FRACTAL_TYPES.Gorgo) return v(-0.5, 0, 1.5);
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
    hybrid: 'MMB',
    twist: 0.6,
    lyapSeq: 'AB',
    breathe: false,
    breatheRadius: 0.04,
    breatheSpeed: 0.05,
    autoIter: true,
    curve: 'Hilbert',
    curveDepth: 6,
    lineWidth: 0.35,
    glow: true,
    buildSeconds: 4,
    ifs: 'Felce di Barnsley',
    ifsQuality: 30,
    ifsGamma: 0.5,
    orbitQuality: 30,
    orbitGamma: 0.5,
    flameSeed: 1,
    attractor: DEFAULT_ATTRACTOR,
    shape3d: SHAPES_3D[0],
    shapeScale: -1.5,
    shapeIter: 10,
    detail3d: 80,
    pitch: 15,
    quatCx: -0.2,
    quatCy: 0.6,
    quatCz: 0.2,
    quatCw: 0.2,
    automaton: AUTOMATA_NAMES[0],
    caRule: 30,
    caSteps: 100,
    caDensity: 0.35,
    tiling: TILING_NAMES[0],
    tilingDepth: 6,
    noiseMode: NOISE_MODES[0],
    noiseOctaves: 6,
    noiseFrequency: 3,
    noiseLacunarity: 2,
    noiseGain: 0.5,
    noiseWarp: 0.7,
    growth: GROWTH_NAMES[0],
    growthParticles: 4000,
    patternSeed: 42,
    attrA: ATTRACTORS[DEFAULT_ATTRACTOR].defaults[0],
    attrB: ATTRACTORS[DEFAULT_ATTRACTOR].defaults[1],
    attrC: ATTRACTORS[DEFAULT_ATTRACTOR].defaults[2],
    attrD: ATTRACTORS[DEFAULT_ATTRACTOR].defaults[3],
    buddhaIter: 1000,
    buddhaMin: 20,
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
    videoSpeed: 1,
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
  // Names come from saved data too (gallery, localStorage): unknown presets fall back.
  p.curve = oneOf(p.curve, Object.keys(CURVE_DEFS), DEFAULT_CURVE);
  p.ifs = oneOf(p.ifs, IFS_NAMES, DEFAULT_IFS);
  p.type = oneOf(p.type, Object.values(FRACTAL_TYPES), def.type);
  // Lyapunov has no Julia mode: a flag left on would come back when switching type.
  if (p.type === LYAPUNOV) p.julia = false;
  p.colorMode = oneOf(p.colorMode, Object.values(COLOR_MODES), def.colorMode);
  p.power = clamp(p.power, 1.5, 8);
  // Nearly integer: the shader and deep.ts must agree on integer vs fractional power.
  if (Math.abs(p.power - Math.round(p.power)) < 1e-6) p.power = Math.round(p.power);
  p.maxIter = Math.round(clamp(p.maxIter, 16, 5000));
  p.bailout = clamp(p.bailout, 2, 1000);
  p.relax = clamp(p.relax, 0.1, 2);
  p.phoenixPx = clamp(p.phoenixPx, -2, 2);
  p.phoenixPy = clamp(p.phoenixPy, -2, 2);
  p.hybrid = hybridSequence(p.hybrid)
    .map((t) => Object.keys(HYBRID_LETTERS).find((k) => HYBRID_LETTERS[k] === t))
    .join('');
  p.twist = clamp(p.twist, -3, 3);
  p.lyapSeq = lyapSequence(p.lyapSeq);
  p.breatheRadius = clamp(p.breatheRadius, 0.001, 0.5);
  p.breatheSpeed = clamp(p.breatheSpeed, 0.005, 0.5);
  p.curveDepth = Math.round(clamp(p.curveDepth, 0, 16));
  p.lineWidth = clamp(p.lineWidth, 0.02, 1);
  p.buildSeconds = clamp(p.buildSeconds, 0, 30);
  p.ifsQuality = clamp(p.ifsQuality, 1, 300);
  p.ifsGamma = clamp(p.ifsGamma, 0.1, 2);
  p.orbitQuality = clamp(p.orbitQuality, 1, 300);
  p.orbitGamma = clamp(p.orbitGamma, 0.1, 2);
  p.flameSeed = Math.round(clamp(p.flameSeed, 0, 999_999));
  p.patternSeed = Math.round(clamp(p.patternSeed, 0, 999_999));
  p.attractor = oneOf(p.attractor, ORBIT_NAMES, DEFAULT_ATTRACTOR);
  p.shape3d = oneOf(p.shape3d, SHAPES_3D, SHAPES_3D[0]);
  p.shapeScale = clamp(p.shapeScale, -3.5, -1.2);
  p.shapeIter = Math.round(clamp(p.shapeIter, 1, p.shape3d === 'Menger' ? 10 : 16));
  p.detail3d = Math.round(clamp(p.detail3d, 16, 200));
  p.pitch = clamp(p.pitch, -85, 85);
  for (const k of ['quatCx', 'quatCy', 'quatCz', 'quatCw'] as const) p[k] = clamp(p[k], -2, 2);
  p.automaton = oneOf(p.automaton, AUTOMATA_NAMES, AUTOMATA_NAMES[0]);
  p.caRule = Math.round(clamp(p.caRule, 0, 255));
  p.caSteps = Math.round(clamp(p.caSteps, 10, 500));
  p.caDensity = clamp(p.caDensity, 0.02, 0.9);
  p.tiling = oneOf(p.tiling, TILING_NAMES, TILING_NAMES[0]);
  p.tilingDepth = Math.round(clamp(p.tilingDepth, 1, 8));
  p.noiseMode = oneOf(p.noiseMode, NOISE_MODES, NOISE_MODES[0]);
  p.noiseOctaves = Math.round(clamp(p.noiseOctaves, 1, 9));
  p.noiseFrequency = clamp(p.noiseFrequency, 0.5, 16);
  p.noiseLacunarity = clamp(p.noiseLacunarity, 1.2, 3);
  p.noiseGain = clamp(p.noiseGain, 0.2, 0.8);
  p.noiseWarp = clamp(p.noiseWarp, 0, 2);
  p.growth = oneOf(p.growth, GROWTH_NAMES, GROWTH_NAMES[0]);
  p.growthParticles = Math.round(clamp(p.growthParticles, 500, p.growth === 'DLA' ? 8000 : 150000));
  for (const k of ['attrA', 'attrB', 'attrC', 'attrD'] as const) p[k] = clamp(p[k], -100, 100);
  p.buddhaIter = Math.round(clamp(p.buddhaIter, 20, 20_000));
  p.buddhaMin = Math.round(clamp(p.buddhaMin, 1, p.buddhaIter));
  p.scale = p.family === THREE_D ? clamp(p.scale, MIN_SCALE_3D, MAX_SCALE_3D) : clamp(p.scale, MIN_SCALE_DEEP, MAX_SCALE);
  p.rotation = clamp(p.rotation, -180, 180);
  p.samples = oneOf(p.samples, [1, 2, 3, 4], def.samples);
  p.resolutionScale = clamp(p.resolutionScale, 0.25, 2);
  p.exportScale = oneOf(p.exportScale, [1, 2, 4], def.exportScale);
  p.videoSpeed = oneOf(p.videoSpeed, [0.5, 1, 2, 4], def.videoSpeed);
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
  if (!isDecimal(p.centerXBig) || !isDecimal(p.centerYBig)) p.centerXBig = p.centerYBig = '';
}

/** A famous view: its type (default Mandelbrot, power 2, no Julia) and where to look. */
export interface Place {
  type?: number;
  julia?: boolean;
  juliaCx?: number;
  juliaCy?: number;
  lyapSeq?: string;
  centerX: number;
  centerY: number;
  scale: number;
}

const T = FRACTAL_TYPES;
export const PLACES: Record<string, Place> = {
  'Mandelbrot · Spirale profonda (×10¹⁴)': { centerX: -0.743643887037151, centerY: 0.13182590420533, scale: 1e-13 },
  'Mandelbrot · Valle dei cavallucci marini': { centerX: -0.7453, centerY: 0.1127, scale: 0.012 },
  'Mandelbrot · Spirale profonda': { centerX: -0.7436447, centerY: 0.1318252, scale: 0.0006 },
  'Mandelbrot · Valle degli elefanti': { centerX: 0.2818, centerY: 0.0108, scale: 0.018 },
  'Mandelbrot · Mini-Mandelbrot sull’antenna': { centerX: -1.7549, centerY: 0, scale: 0.03 },
  'Mandelbrot · Tripla spirale': { centerX: -0.0881, centerY: 0.6555, scale: 0.012 },
  'Burning Ship · L’armada': { type: T['Burning Ship'], centerX: -1.762, centerY: 0.028, scale: 0.05 },
  'Seno · Bordo di un bulbo': { type: T['Seno (c·sin z)'], centerX: 1.38, centerY: 0.62, scale: 0.15 },
  'Seno · Julia c = 1 + 0,1i': { type: T['Seno (c·sin z)'], julia: true, juliaCx: 1, juliaCy: 0.1, centerX: 0, centerY: 0, scale: 3 },
  'Esponenziale · Capelli': { type: T['Esponenziale (c·eᶻ)'], centerX: 2.2, centerY: 0, scale: 0.8 },
  'Esponenziale · Julia c = 0,38': { type: T['Esponenziale (c·eᶻ)'], julia: true, juliaCx: 0.38, juliaCy: 0, centerX: 0, centerY: 0, scale: 3 },
  'Lyapunov · Zircon Zity': { type: T.Lyapunov, lyapSeq: 'BBBBBBAAAAAA', centerX: 2.95, centerY: 3.7, scale: 0.3 },
  'Lyapunov · AABAB': { type: T.Lyapunov, lyapSeq: 'AABAB', centerX: 3.7, centerY: 2.95, scale: 0.45 },
  'Lyapunov · ABBA': { type: T.Lyapunov, lyapSeq: 'ABBA', centerX: 3.2, centerY: 3.2, scale: 0.8 },
};

/** Relative GPU cost of a full-quality frame (1 = defaults at 1280×960). */
export function relativeCost(p: Params, pixels: number, iterations: number): number {
  if (p.family !== COMPLEX) return 0;
  return (pixels * p.samples * p.samples * iterations * (isRootFinding(p.type) ? 3 : isMagnet(p.type) || isTranscendental(p.type) ? 2 : 1) * (shades3d(p) ? 1.4 : 1)) / (1280 * 960 * 4 * 500);
}
