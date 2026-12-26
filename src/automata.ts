/**
 * Cellular automata drawn pixel by pixel on the 2D canvas: elementary 1D rules (Rule 30, 90,
 * 110…) as spacetime diagrams (one row per pixel), and Conway's Game of Life / HighLife on a
 * toroidal grid. Everything is deterministic from the seed, so links reproduce the image.
 */
import { BaseCanvasJob } from './canvasJob';
import { paletteRgb } from './curveRenderer';
import { t } from './i18n';
import type { Params } from './params';
import { mulberry32 } from './rng';

/** One elementary CA row from the previous one (zero boundary). */
export function elementaryRow(prev: Uint8Array, rule: number, out: Uint8Array): void {
  const n = prev.length;
  for (let x = 0; x < n; x++) {
    const l = x > 0 ? prev[x - 1] : 0;
    const c = prev[x];
    const r = x + 1 < n ? prev[x + 1] : 0;
    out[x] = (rule >> ((l << 2) | (c << 1) | r)) & 1;
  }
}

/** Rule number encoded in a preset name ("Regola 30" → 30), or the custom parameter. */
export function ruleOf(p: Params): number {
  const m = /(\d+)/.exec(p.automaton);
  return p.automaton === 'Regola personalizzata' || !m ? p.caRule : Number(m[1]) & 255;
}

/** Advances a Life-like grid by one generation. `born` lists neighbour counts that create a cell. */
export function lifeStep(cur: Uint8Array, next: Uint8Array, w: number, h: number, born: number[]): void {
  for (let y = 0; y < h; y++) {
    const ym = y > 0 ? y - 1 : h - 1;
    const yp = y + 1 < h ? y + 1 : 0;
    for (let x = 0; x < w; x++) {
      const xm = x > 0 ? x - 1 : w - 1;
      const xp = x + 1 < w ? x + 1 : 0;
      const i = y * w + x;
      const n =
        cur[ym * w + xm] + cur[ym * w + x] + cur[ym * w + xp] +
        cur[y * w + xm] + cur[y * w + xp] +
        cur[yp * w + xm] + cur[yp * w + x] + cur[yp * w + xp];
      next[i] = cur[i] ? (n === 2 || n === 3 ? 1 : 0) : born.includes(n) ? 1 : 0;
    }
  }
}


export class AutomataJob extends BaseCanvasJob {
  private img: ImageData;
  private row = 0;
  private life = false;
  private rule = 30;
  private prev: Uint8Array;
  private cur: Uint8Array;
  private next: Uint8Array;
  private gen = 0;
  private readonly totalSteps: number;
  private readonly cell: number;
  private readonly gw: number;
  private readonly gh: number;
  private readonly gridCanvas: HTMLCanvasElement;
  private readonly age: Uint8Array;
  private lastPaint = 0;

  constructor(p: Params, colorShift: number, w: number, h: number) {
    super(p, colorShift, w, h);
    this.life = p.automaton === 'Gioco della vita' || p.automaton === 'HighLife';
    this.rule = ruleOf(p);
    this.img = new ImageData(w, h);
    const bg = p.interior.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
    const d = this.img.data;
    for (let i = 0; i < w * h; i++) {
      d[4 * i] = bg[0];
      d[4 * i + 1] = bg[1];
      d[4 * i + 2] = bg[2];
      d[4 * i + 3] = 255;
    }
    if (this.life) {
      // About 240 cells across the shorter side; cell size in screen pixels.
      this.cell = Math.max(1, Math.round(Math.min(w, h) / 240));
      this.gw = Math.ceil(w / this.cell);
      this.gh = Math.ceil(h / this.cell);
      this.cur = new Uint8Array(this.gw * this.gh);
      this.next = new Uint8Array(this.gw * this.gh);
      this.age = new Uint8Array(this.gw * this.gh);
      this.prev = new Uint8Array(0);
      this.gridCanvas = document.createElement('canvas');
      this.gridCanvas.width = this.gw;
      this.gridCanvas.height = this.gh;
      const rnd = mulberry32(p.patternSeed * 2654435761 + 1);
      for (let i = 0; i < this.cur.length; i++) if (rnd() < p.caDensity) this.cur[i] = 1;
      this.totalSteps = p.caSteps;
    } else {
      this.cell = 1;
      this.gw = w;
      this.gh = h;
      this.prev = new Uint8Array(w);
      this.cur = new Uint8Array(w);
      this.next = new Uint8Array(w);
      this.prev[w >> 1] = 1;
      this.age = new Uint8Array(0);
      this.gridCanvas = document.createElement('canvas');
      this.totalSteps = h;
    }
  }

  step(ctx: CanvasRenderingContext2D, ms: number): void {
    const t0 = performance.now();
    const p = this.params;
    if (this.life) {
      const born = p.automaton === 'HighLife' ? [3, 6] : [3];
      while (this.gen < this.totalSteps && performance.now() - t0 < ms) {
        lifeStep(this.cur, this.next, this.gw, this.gh, born);
        for (let i = 0; i < this.cur.length; i++) {
          if (this.next[i]) this.age[i] = Math.min(255, this.age[i] + 1);
          else this.age[i] = 0;
        }
        [this.cur, this.next] = [this.next, this.cur];
        this.gen++;
      }
      this.progress = this.gen / this.totalSteps;
      this.info = `${this.gen} ${t('generazioni')}`;
      const now = performance.now();
      if (this.gen >= this.totalSteps) {
        this.paintLife(ctx);
        this.finish();
      } else if (this.lastPaint === 0 || now - this.lastPaint > 120) {
        this.lastPaint = now;
        this.paintLife(ctx);
      }
      return;
    }
    const d = this.img.data;
    while (this.row < this.h && performance.now() - t0 < ms) {
      const y = this.row;
      if (y === 0) this.cur.set(this.prev);
      else {
        elementaryRow(this.prev, this.rule, this.cur);
        this.prev.set(this.cur);
      }
      const [r, g, b] = paletteRgb(p, (y / this.h) * p.colorFreq * 2 + p.colorOffset + this.colorShift);
      const off = y * this.w * 4;
      for (let x = 0; x < this.w; x++) {
        if (this.cur[x]) {
          d[off + 4 * x] = r;
          d[off + 4 * x + 1] = g;
          d[off + 4 * x + 2] = b;
        }
      }
      this.row++;
    }
    this.progress = this.row / this.h;
    this.info = t('Regola {rule}', { rule: this.rule });
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.putImageData(this.img, 0, 0);
    if (this.row >= this.h) this.finish();
  }

  private paintLife(ctx: CanvasRenderingContext2D): void {
    const p = this.params;
    const gctx = this.gridCanvas.getContext('2d')!;
    const img = gctx.createImageData(this.gw, this.gh);
    const d = img.data;
    const bg = p.interior.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255));
    for (let i = 0, o = 0; i < this.cur.length; i++, o += 4) {
      if (this.cur[i]) {
        const [r, g, b] = paletteRgb(p, (Math.min(255, this.age[i]) / 60) * p.colorFreq + p.colorOffset + this.colorShift);
        d[o] = r;
        d[o + 1] = g;
        d[o + 2] = b;
      } else {
        d[o] = bg[0];
        d[o + 1] = bg[1];
        d[o + 2] = bg[2];
      }
      d[o + 3] = 255;
    }
    gctx.putImageData(img, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.gridCanvas, 0, 0, this.w, this.h);
  }

  // step receives the context; keep it for the final Life paint without threading it through.
}
