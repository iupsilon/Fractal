import type { Params } from './params';
import type { RenderTarget, Renderer } from './renderer';
import { RenderJob, planTiles, tileCost, tileSizeFor, type Tile } from './scheduler';
import { toImageData } from './images';
import { histKey, probeTiles } from './histogram';
import { t } from './i18n';

/** Browsers refuse or crash on 2D canvases much larger than these. */
export const MAX_EXPORT_PIXELS = 64 * 1024 * 1024;
export const MAX_EXPORT_SIDE = 16384;

/**
 * High-resolution render done tile by tile into a small GPU target, each tile read back
 * into a 2D canvas. GPU memory stays at one tile; the job can be cancelled between tiles.
 */
export class ExportJob {
  readonly job: RenderJob;
  readonly out: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly target: RenderTarget;
  /** One-sample render of the tile plus a 1-pixel border: guide of the adaptive antialiasing. */
  private readonly guide: RenderTarget | null;
  private readonly histKey: string;

  constructor(
    private readonly renderer: Renderer,
    params: Params,
    colorShift: number,
    readonly width: number,
    readonly height: number,
    /** Fewest samples per pixel side (PNG exports: 2, for clean edges). */
    minSamples = 2,
    /** Histogram colouring from this view's counts instead of the export's own (zoom video). */
    private readonly histFrom: Params = params,
  ) {
    this.histKey = histKey(histFrom);
    this.out = document.createElement('canvas');
    this.out.width = width;
    this.out.height = height;
    const ctx = this.out.getContext('2d');
    if (!ctx) throw new Error(t('Il browser non riesce a creare un’immagine {w}×{h}.', { w: width, h: height }));
    this.ctx = ctx;
    const samples = Math.max(minSamples, params.samples);
    const size = tileSizeFor(params, samples);
    const probe = probeTiles(histFrom, width, height, (k) => renderer.hasHistogram(k));
    this.job = new RenderJob([...probe, ...planTiles(width, height, size, [samples])], params, colorShift, histFrom);
    this.target = renderer.createTarget(size, size);
    this.guide = samples > 1 ? renderer.createTarget(size + 2, size + 2) : null;
  }

  /** Renders tiles until `budget` work units are spent (at least one tile). Returns units used. */
  step(budget: number): number {
    let used = 0;
    // An antialiased tile also renders its one-sample guide.
    const cost = (t: Tile) => tileCost(t, this.job.params) + (this.guide ? tileCost({ ...t, samples: 1 }, this.job.params) : 0);
    for (let t = this.job.peek(); t && (used === 0 || used + cost(t) <= budget); t = this.job.peek()) {
      this.job.take();
      if (t.probe) {
        used += tileCost(t, this.histFrom);
        this.renderer.drawProbe(this.histFrom, t, [this.width, this.height]);
        continue;
      }
      used += cost(t);
      const res: [number, number] = [this.width, this.height];
      const origin: [number, number] = [t.x - 1, t.y - 1];
      if (this.guide) {
        this.renderer.drawTile(this.guide, this.job.params, { colorShift: this.job.colorShift, samples: 1, histKey: this.histKey }, { res, dst: [0, 0, t.w + 2, t.h + 2], offset: origin });
      }
      this.renderer.drawTile(
        this.target,
        this.job.params,
        { colorShift: this.job.colorShift, samples: t.samples, guide: this.guide ? { target: this.guide, origin } : undefined, histKey: this.histKey },
        { res, dst: [0, 0, t.w, t.h], offset: [t.x, t.y] },
      );
      const px = this.renderer.read(this.target, 0, 0, t.w, t.h);
      this.ctx.putImageData(toImageData(px, t.w, t.h), t.x, this.height - t.y - t.h);
    }
    return used;
  }

  dispose(): void {
    this.renderer.deleteTarget(this.target);
    if (this.guide) this.renderer.deleteTarget(this.guide);
  }
}
