import type { CurvePath } from './curves';
import type { Params } from './params';

/** Same cosine palette as the shader, evaluated on the CPU. */
export function paletteRgb(p: Params, t: number): [number, number, number] {
  const ch = (i: number) => {
    const v = p.palA[i] + p.palB[i] * Math.cos(2 * Math.PI * (p.palC[i] * t + p.palD[i]));
    return Math.round(Math.min(1, Math.max(0, v)) * 255);
  };
  return [ch(0), ch(1), ch(2)];
}

export function paletteCss(p: Params, t: number): string {
  const [r, g, b] = paletteRgb(p, t);
  return `rgb(${r} ${g} ${b})`;
}

const cssColor = (c: number[]) => `rgb(${c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(' ')})`;

/**
 * Sets the world→pixel transform matching the shader mapping (see screenToComplex):
 * height of the view = 2·scale world units, y up, rotated by params.rotation.
 * Returns pixels per world unit.
 */
function applyView(ctx: CanvasRenderingContext2D, w: number, h: number, p: Params): number {
  const k = h / (2 * p.scale);
  ctx.setTransform(k, 0, 0, -k, w / 2, h / 2);
  ctx.rotate((-p.rotation * Math.PI) / 180);
  ctx.translate(-p.centerX, -p.centerY);
  return k;
}

export function clearCurveCanvas(ctx: CanvasRenderingContext2D, w: number, h: number, p: Params): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = cssColor(p.interior);
  ctx.fillRect(0, 0, w, h);
}

/**
 * Draws segments [from, to) of the path. Consecutive segments share one stroke per
 * colour chunk: per-segment strokes would be far too slow for a million segments.
 */
export function drawCurveSegments(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  path: CurvePath,
  p: Params,
  colorShift: number,
  from: number,
  to: number,
): void {
  const k = applyView(ctx, w, h, p);
  const pts = path.points;
  const n = path.segments;
  const chunk = Math.max(1, Math.ceil(n / 4096));
  const width = Math.max(path.segmentLength * p.lineWidth, 1 / k);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (path.levels) {
    drawBranches(ctx, path, p, colorShift, from, to, width, 1 / k);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return;
  }

  for (let s = from; s < to; ) {
    const e = Math.min(to, s - (s % chunk) + chunk);
    const t = ((s + e) / 2 / n) * p.colorFreq * 4 + p.colorOffset + colorShift;
    ctx.beginPath();
    ctx.moveTo(pts[2 * s], pts[2 * s + 1]);
    for (let i = s + 1; i <= e; i++) ctx.lineTo(pts[2 * i], pts[2 * i + 1]);
    const color = paletteCss(p, t);
    if (p.glow) {
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = width * 3.2;
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
    s = e;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

/**
 * Branching paths (plants): one stroke per run of segments at the same branching level, coloured
 * by level (trunk → twigs) and thinner towards the tips; NaN points are pen-up breaks.
 */
function drawBranches(
  ctx: CanvasRenderingContext2D,
  path: CurvePath,
  p: Params,
  colorShift: number,
  from: number,
  to: number,
  width: number,
  minWidth: number,
): void {
  const pts = path.points;
  const lv = path.levels!;
  const maxLevel = Math.max(1, path.maxLevel);
  let i = from;
  while (i < to) {
    // Skip breaks and find a run [i, j] of connected points on one level.
    if (Number.isNaN(pts[2 * i]) || Number.isNaN(pts[2 * i + 2])) {
      i++;
      continue;
    }
    const level = lv[i + 1];
    let j = i + 1;
    while (j < to && !Number.isNaN(pts[2 * j + 2]) && lv[j + 1] === level) j++;
    ctx.beginPath();
    ctx.moveTo(pts[2 * i], pts[2 * i + 1]);
    for (let q = i + 1; q <= j; q++) ctx.lineTo(pts[2 * q], pts[2 * q + 1]);
    const f = level / maxLevel;
    const color = paletteCss(p, f * p.colorFreq + p.colorOffset + colorShift);
    const lw = Math.max(width * (1 + 3 * (1 - f) ** 2), minWidth);
    if (p.glow) {
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = lw * 3.2;
      ctx.strokeStyle = color;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    ctx.lineWidth = lw;
    ctx.strokeStyle = color;
    ctx.stroke();
    i = j;
  }
}

/** Progressive drawing of a curve: either animated over `buildSeconds`, or as fast as a frame allows. */
export class CurveJob {
  private readonly started = performance.now();
  private finishedAt = 0;
  private pausedAt = 0;
  private pausedTotal = 0;
  private next = 0;
  private cleared = false;

  constructor(
    readonly path: CurvePath,
    readonly params: Params,
    readonly colorShift: number,
    /** Animate the construction (curve or depth changed) instead of redrawing at full speed. */
    private readonly animate: boolean,
    /** Draw straight on the visible canvas (it was just cleared, so there is no old image to keep). */
    private readonly direct = false,
  ) {}

  get done(): boolean {
    return this.next >= this.path.segments && this.cleared;
  }

  get progress(): number {
    return this.path.segments === 0 ? 1 : this.next / this.path.segments;
  }

  get paused(): boolean {
    return this.pausedAt !== 0;
  }

  set paused(v: boolean) {
    if (v === this.paused || this.done) return;
    const now = performance.now();
    if (v) this.pausedAt = now;
    else {
      this.pausedTotal += now - this.pausedAt;
      this.pausedAt = 0;
    }
  }

  get elapsed(): number {
    return ((this.finishedAt || performance.now()) - this.started - this.pausedTotal) / 1000;
  }

  /**
   * Non-animated redraws (view, colour or line changes) go to an offscreen buffer that replaces
   * the visible image only when complete, so the old picture stays up instead of flickering.
   */
  private buffer: HTMLCanvasElement | null = null;

  /** Draws the next slice; stays under `msBudget` of CPU time. */
  step(ctx: CanvasRenderingContext2D, w: number, h: number, msBudget: number): void {
    const t0 = performance.now();
    let target2d = ctx;
    if (!this.animate && !this.direct) {
      if (!this.buffer) {
        this.buffer = document.createElement('canvas');
        this.buffer.width = w;
        this.buffer.height = h;
      }
      target2d = this.buffer.getContext('2d') ?? ctx;
    }
    if (!this.cleared) {
      clearCurveCanvas(target2d, w, h, this.params);
      this.cleared = true;
    }
    const n = this.path.segments;
    const build = this.params.buildSeconds;
    // Animated: the target grows with active time, so the curve unfolds at a steady pace.
    const chunk = Math.max(1, Math.ceil(n / 4096));
    // Slice ends sit on colour-chunk boundaries (or at n): drawCurveSegments colours each call by
    // its midpoint, so a chunk drawn in two calls would get two colours and a seam.
    const align = (i: number) => (i >= n ? n : i - (i % chunk));
    const target =
      this.animate && build > 0 ? align(Math.ceil((n * (t0 - this.started - this.pausedTotal)) / (build * 1000))) : n;
    const slice = Math.max(256, chunk * 16);
    while (this.next < target && performance.now() - t0 < msBudget) {
      const end = Math.min(target, align(this.next + slice));
      drawCurveSegments(target2d, w, h, this.path, this.params, this.colorShift, this.next, end);
      this.next = end;
    }
    if (this.next >= n && !this.finishedAt) {
      this.finishedAt = performance.now();
      if (this.buffer && target2d !== ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 1;
        ctx.drawImage(this.buffer, 0, 0);
      }
      this.buffer = null;
    }
  }
}
