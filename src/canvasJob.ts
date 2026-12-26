import type { Params } from './params';

/**
 * Common timing/progress interface of the CPU-drawn fractal families (automata, tilings,
 * fractal noise, DLA/Eden): main renders them on the 2D canvas with a per-frame time budget.
 */
export abstract class BaseCanvasJob {
  done = false;
  progress = 0;
  /** Short extra line for the status bar (counts, generations…). */
  info = '';
  private readonly started = performance.now();
  private finishedAt = 0;
  private pausedAt = 0;
  private pausedTotal = 0;

  constructor(
    readonly params: Params,
    readonly colorShift: number,
    readonly w: number,
    readonly h: number,
  ) {}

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
    const end = this.finishedAt || performance.now();
    return (end - this.started - this.pausedTotal) / 1000;
  }

  protected finish(): void {
    this.progress = 1;
    this.done = true;
    this.finishedAt = performance.now();
  }

  /** Draws for at most `ms` of CPU time. */
  abstract step(ctx: CanvasRenderingContext2D, ms: number): void;

  /** Frees offscreen buffers; called when the job is replaced before finishing. */
  dispose(): void {}
}
