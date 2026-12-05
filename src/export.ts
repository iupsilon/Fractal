import type { Params } from './params';
import type { RenderTarget, Renderer } from './renderer';
import { RenderJob, planTiles, tileCost, tileSizeFor } from './scheduler';
import { toImageData } from './images';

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

  constructor(
    private readonly renderer: Renderer,
    params: Params,
    colorShift: number,
    readonly width: number,
    readonly height: number,
    /** Fewest samples per pixel side (PNG exports: 2, for clean edges). */
    minSamples = 2,
  ) {
    this.out = document.createElement('canvas');
    this.out.width = width;
    this.out.height = height;
    const ctx = this.out.getContext('2d');
    if (!ctx) throw new Error(`Il browser non riesce a creare un'immagine ${width}×${height}: scegli una dimensione minore.`);
    this.ctx = ctx;
    const samples = Math.max(minSamples, params.samples);
    const size = tileSizeFor(params, samples);
    this.job = new RenderJob(planTiles(width, height, size, [samples]), params, colorShift);
    this.target = renderer.createTarget(size, size);
  }

  /** Renders tiles until `budget` work units are spent (at least one tile). Returns units used. */
  step(budget: number): number {
    let used = 0;
    for (let t = this.job.peek(); t && (used === 0 || used + tileCost(t, this.job.params) <= budget); t = this.job.peek()) {
      this.job.take();
      used += tileCost(t, this.job.params);
      this.renderer.drawTile(
        this.target,
        this.job.params,
        { colorShift: this.job.colorShift, samples: t.samples },
        { res: [this.width, this.height], dst: [0, 0, t.w, t.h], offset: [t.x, t.y] },
      );
      const px = this.renderer.read(this.target, 0, 0, t.w, t.h);
      this.ctx.putImageData(toImageData(px, t.w, t.h), t.x, this.height - t.y - t.h);
    }
    return used;
  }

  dispose(): void {
    this.renderer.deleteTarget(this.target);
  }
}
