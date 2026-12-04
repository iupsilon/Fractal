export type Vec3 = [number, number, number];

// Values are the shader's u_type / u_colorMode ints (see fractal.frag.glsl).
export const FRACTAL_TYPES = {
  Mandelbrot: 0,
  'Burning Ship': 1,
  Tricorn: 2,
  Newton: 3,
} as const;

export const COLOR_MODES = {
  'Smooth (iterazioni)': 0,
  'Orbit trap: punto': 1,
  'Orbit trap: croce': 2,
  'Stripe average': 3,
} as const;

export const NEWTON = FRACTAL_TYPES.Newton;

export interface Params {
  // fractal
  type: number;
  julia: boolean;
  juliaCx: number;
  juliaCy: number;
  power: number;
  maxIter: number;
  bailout: number;
  relax: number;
  // view
  centerX: number;
  centerY: number;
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
  // export
  exportScale: number;
}

/** Below this the float32 shader runs out of precision and pixels turn blocky. */
export const MIN_SCALE = 2e-5;
export const MAX_SCALE = 20;

export function defaultView(type: number, julia: boolean): { centerX: number; centerY: number; scale: number } {
  if (julia || type === NEWTON) return { centerX: 0, centerY: 0, scale: 1.6 };
  if (type === FRACTAL_TYPES['Burning Ship']) return { centerX: -0.35, centerY: 0.35, scale: 1.6 };
  if (type === FRACTAL_TYPES.Tricorn) return { centerX: -0.3, centerY: 0, scale: 1.5 };
  return { centerX: -0.6, centerY: 0, scale: 1.3 };
}

export function createDefaultParams(): Params {
  return {
    type: FRACTAL_TYPES.Mandelbrot,
    julia: false,
    juliaCx: -0.8,
    juliaCy: 0.156,
    power: 2,
    maxIter: 500,
    bailout: 256,
    relax: 1,
    ...defaultView(FRACTAL_TYPES.Mandelbrot, false),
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
    exportScale: 2,
  };
}
