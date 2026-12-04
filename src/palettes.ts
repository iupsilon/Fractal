import type { Params, Vec3 } from './params';

/** Cosine palette coefficients: colour(t) = a + b * cos(2pi * (c * t + d)). */
export interface Palette {
  a: Vec3;
  b: Vec3;
  c: Vec3;
  d: Vec3;
}

export const PALETTES: Record<string, Palette> = {
  Arcobaleno: { a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [0, 0.33, 0.67] },
  Fuoco: { a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 1], d: [0, 0.1, 0.2] },
  Elettrico: { a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 1, 0.5], d: [0.8, 0.9, 0.3] },
  Tramonto: { a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [1, 0.7, 0.4], d: [0, 0.15, 0.2] },
  Psichedelico: { a: [0.5, 0.5, 0.5], b: [0.5, 0.5, 0.5], c: [2, 1, 0], d: [0.5, 0.2, 0.25] },
  Rame: { a: [0.8, 0.5, 0.4], b: [0.2, 0.4, 0.2], c: [2, 1, 1], d: [0, 0.25, 0.25] },
  Oceano: { a: [0.1, 0.35, 0.5], b: [0.3, 0.35, 0.45], c: [1, 1, 1], d: [0.55, 0.45, 0.35] },
  Oro: { a: [0.6, 0.45, 0.25], b: [0.4, 0.35, 0.25], c: [1, 1, 1], d: [0, 0.05, 0.15] },
  // Meant for the 3D light: mid-tones that the shading turns into metal, enamel and shells.
  Smeraldo: { a: [0.25, 0.55, 0.45], b: [0.25, 0.35, 0.3], c: [1, 1, 1], d: [0.6, 0.0, 0.1] },
  Pavone: { a: [0.45, 0.4, 0.6], b: [0.4, 0.45, 0.4], c: [1, 1, 0.7], d: [0.3, 0.55, 0.75] },
  Argento: { a: [0.62, 0.64, 0.7], b: [0.3, 0.3, 0.32], c: [1, 1, 1], d: [0, 0.02, 0.05] },
  Conchiglia: { a: [0.6, 0.45, 0.35], b: [0.35, 0.3, 0.3], c: [1, 1, 1], d: [0.05, 0.15, 0.5] },
  Turchese: { a: [0.3, 0.5, 0.6], b: [0.35, 0.4, 0.4], c: [1, 1, 1.2], d: [0.65, 0.4, 0.2] },
  Neon: { a: [0.5, 0.4, 0.55], b: [0.5, 0.5, 0.45], c: [1.5, 1, 2], d: [0.9, 0.2, 0.5] },
};

/** Copies in place: GUI controllers stay bound to the same arrays. */
export function applyPalette(params: Params, p: Palette): void {
  const set = (dst: Vec3, src: Vec3) => dst.splice(0, 3, ...src);
  set(params.palA, p.a);
  set(params.palB, p.b);
  set(params.palC, p.c);
  set(params.palD, p.d);
}

export function randomPalette(): Palette {
  const r = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
  const pick = () => [0.5, 1, 1, 1.5, 2][Math.floor(Math.random() * 5)];
  return {
    a: [r(0.3, 0.7), r(0.3, 0.7), r(0.3, 0.7)],
    b: [r(0.25, 0.5), r(0.25, 0.5), r(0.25, 0.5)],
    c: [pick(), pick(), pick()],
    d: [Math.random(), Math.random(), Math.random()],
  };
}
