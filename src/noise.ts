/**
 * Procedural fractal noise painted on the 2D canvas: gradient-noise fBm, ridged multifractal
 * ("mountains"), turbulence, domain-warped fBm and wood veins. Everything is a pure function of
 * the coordinates and the seed, so links reproduce the exact image.
 */
import { BaseCanvasJob } from './canvasJob';
import { paletteRgb } from './curveRenderer';
import { t } from './i18n';
import type { Params } from './params';

export interface NoiseSettings {
  octaves: number;
  lacunarity: number;
  gain: number;
  warp: number;
  seed: number;
}

const TAU = Math.PI * 2;

/** Integer lattice hash → uint32. */
function hashInt(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return h >>> 0;
}

/** 16 unit gradient vectors, indexed by the low hash bits: avoids trig per lattice corner. */
const GRADIENTS = Array.from({ length: 16 }, (_, i) => {
  const a = (i * TAU) / 16;
  return [Math.cos(a), Math.sin(a)] as const;
});

/**
 * 2D gradient noise (Perlin style) at (x, y), roughly in [-1, 1].
 * Lattice gradients are hashed from seed and picked from a 16-entry table.
 */
export function gradientNoise(x: number, y: number, seed: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const g00 = GRADIENTS[hashInt(ix, iy, seed) & 15];
  const g10 = GRADIENTS[hashInt(ix + 1, iy, seed) & 15];
  const g01 = GRADIENTS[hashInt(ix, iy + 1, seed) & 15];
  const g11 = GRADIENTS[hashInt(ix + 1, iy + 1, seed) & 15];
  const n00 = g00[0] * fx + g00[1] * fy;
  const n10 = g10[0] * (fx - 1) + g10[1] * fy;
  const n01 = g01[0] * fx + g01[1] * (fy - 1);
  const n11 = g11[0] * (fx - 1) + g11[1] * (fy - 1);
  const nx0 = n00 + (n10 - n00) * u;
  const nx1 = n01 + (n11 - n01) * u;
  // The max magnitude of 2D gradient noise with unit gradients is about √2/2·√2 = 1; scale a bit.
  return (nx0 + (nx1 - nx0) * v) * 1.35;
}

/** Fractional Brownian motion, weighted average of octaves, roughly in [-1, 1]. */
export function fbm(x: number, y: number, s: NoiseSettings): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  const oct = Math.max(1, Math.round(s.octaves));
  for (let i = 0; i < oct; i++) {
    sum += gradientNoise(fx, fy, s.seed + i * 1013) * amp;
    norm += amp;
    amp *= s.gain;
    fx *= s.lacunarity;
    fy *= s.lacunarity;
  }
  return sum / norm;
}

/** Turbulence: sum of |noise| octaves, in [0, 1]. */
function turbulence(x: number, y: number, s: NoiseSettings): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let fx = x;
  let fy = y;
  const oct = Math.max(1, Math.round(s.octaves));
  for (let i = 0; i < oct; i++) {
    sum += Math.abs(gradientNoise(fx, fy, s.seed + i * 1013)) * amp;
    norm += amp;
    amp *= s.gain;
    fx *= s.lacunarity;
    fy *= s.lacunarity;
  }
  return Math.min(1, sum / norm);
}

/** Ridged multifractal: sharp ridges around zero crossings, in [0, 1]. */
function ridged(x: number, y: number, s: NoiseSettings): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  let weight = 1;
  let fx = x;
  let fy = y;
  const oct = Math.max(1, Math.round(s.octaves));
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(gradientNoise(fx, fy, s.seed + i * 1013));
    n = n * n * weight;
    weight = Math.min(1, Math.max(0, n * 1.8));
    sum += n * amp;
    norm += amp;
    amp *= s.gain;
    fx *= s.lacunarity;
    fy *= s.lacunarity;
  }
  return Math.min(1, sum / norm);
}

/** Value of the chosen noise mode in [0, 1]; (x, y) are already scaled by noiseFrequency. */
export function noiseValue(mode: string, x: number, y: number, s: NoiseSettings): number {
  let v: number;
  switch (mode) {
    case 'Montagne (ridged)':
      v = ridged(x, y, s);
      break;
    case 'Turbolenza':
      v = turbulence(x, y, s);
      break;
    case 'Dominio deformato': {
      // Two-stage domain warp: the noise offsets its own coordinates before the fBm.
      const w = s.warp;
      const qx = fbm(x + 5.2, y + 1.3, s);
      const qy = fbm(x - 3.1, y + 4.7, s);
      const rx = fbm(x + 2.4 * w * qx + 1.7, y + 2.4 * w * qy + 9.2, s);
      const ry = fbm(x + 2.4 * w * qx - 8.3, y + 2.4 * w * qy + 2.8, s);
      v = 0.5 + 0.5 * fbm(x + 1.6 * w * rx, y + 1.6 * w * ry, s);
      break;
    }
    case 'Vene di legno': {
      // Concentric rings whose spacing is disturbed by turbulence, plus a fine grain.
      const r = Math.hypot(x, y);
      const turb = turbulence(x * 0.7, y * 0.7, s);
      const rings = Math.sin((r * 1.9 + 2.8 * s.warp * turb) * 2.2);
      const grain = 0.5 + 0.5 * fbm(x * 2.5, y * 2.5, s);
      v = 0.5 + 0.5 * rings * (0.65 + 0.35 * grain);
      break;
    }
    default:
      v = 0.5 + 0.5 * fbm(x, y, s);
  }
  return Math.min(1, Math.max(0, v));
}

export function noiseSettings(p: Params): NoiseSettings {
  return {
    octaves: p.noiseOctaves,
    lacunarity: p.noiseLacunarity,
    gain: p.noiseGain,
    warp: p.noiseWarp,
    seed: p.patternSeed,
  };
}

/** Progressive noise field drawn on the 2D canvas, row by row within the frame budget. */
export class NoiseJob extends BaseCanvasJob {
  private readonly img: ImageData;
  private row = 0;
  private col = 0;
  private readonly settings: NoiseSettings;
  private lastPaint = 0;

  constructor(p: Params, colorShift: number, w: number, h: number) {
    super(p, colorShift, w, h);
    this.img = new ImageData(w, h);
    this.settings = noiseSettings(p);
    // Fill with background so partially drawn rows never show transparent pixels.
    const bg = p.interior.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
    const d = this.img.data;
    for (let i = 0, o = 0; i < w * h; i++, o += 4) {
      d[o] = bg[0];
      d[o + 1] = bg[1];
      d[o + 2] = bg[2];
      d[o + 3] = 255;
    }
    this.info = t(p.noiseMode);
  }

  step(ctx: CanvasRenderingContext2D, ms: number): void {
    const t0 = performance.now();
    const p = this.params;
    const w = this.w;
    const h = this.h;
    const k = h / (2 * p.scale);
    const a = (p.rotation * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    const cx = p.centerX + p.centerXLo;
    const cy = p.centerY + p.centerYLo;
    const d = this.img.data;
    const freq = p.noiseFrequency;
    const wood = p.noiseMode === 'Vene di legno';
    const colorScale = p.colorFreq * 2;
    const colorOff = p.colorOffset + this.colorShift;
    while (this.row < h) {
      if ((this.row > 0 || this.col > 0) && performance.now() - t0 >= ms) break;
      const y = this.row;
      // Pixel → world, inverse of curveRenderer's view mapping.
      const sy = -(y + 0.5 - h / 2) / k;
      const off = y * w * 4;
      while (this.col < w) {
        const x = this.col;
        const sx = (x + 0.5 - w / 2) / k;
        const wx = cx + cos * sx - sin * sy;
        const wy = cy + sin * sx + cos * sy;
        // Wood rings are centred on the unit-square figure, like the other previews.
        const n = noiseValue(
          p.noiseMode,
          wood ? (wx - 0.5) * freq : wx * freq,
          wood ? (wy - 0.5) * freq : wy * freq,
          this.settings,
        );
        const [r, g, b] = paletteRgb(p, n * colorScale + colorOff);
        const o = off + x * 4;
        d[o] = r;
        d[o + 1] = g;
        d[o + 2] = b;
        this.col++;
        // Check the budget inside long rows too (warp evaluates several fBm per pixel).
        if ((this.col & 31) === 0 && performance.now() - t0 >= ms) break;
      }
      if (this.col < w) break;
      this.col = 0;
      this.row++;
    }
    const now = performance.now();
    if (this.row >= h || now - this.lastPaint > 60) {
      this.lastPaint = now;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.putImageData(this.img, 0, 0);
    }
    this.progress = (this.row * w + this.col) / (w * h);
    if (this.row >= h) this.finish();
  }
}
