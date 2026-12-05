/**
 * Buddhabrot: instead of colouring each c by its escape time, the whole orbit z₀ … z_n of
 * random points c is drawn as a density image (see DensityJob). Escaping orbits give the
 * Buddhabrot, the orbits that never escape the Anti-Buddhabrot. Points are coloured by the
 * length of their orbit (long orbits = filaments near the boundary), which gives the
 * multicoloured look of the Nebulabrot with the current palette.
 *
 * The complex plane is mapped into the unit square turned a quarter: the real axis points down,
 * so the figure sits upright (head at the top, as the Buddhabrot is usually shown).
 */
import { DensityJob } from './density';
import type { Params } from './params';

export const BUDDHA = 'Buddhabrot';
export const ANTI_BUDDHA = 'Anti-Buddhabrot';
export const BUDDHA_NAMES = [BUDDHA, ANTI_BUDDHA];
export const isBuddha = (name: string) => BUDDHA_NAMES.includes(name);

/** Complex plane → world: world x = 0.5 + K·im, world y = 0.5 − K·(re − RE0). */
const K = 1 / 3;
const RE0 = -0.5;
/** Region sampled for c: covers the whole Mandelbrot set. */
const RE_MIN = -2;
const RE_MAX = 0.5;
const IM_MAX = 1.3;

/** Main cardioid and period-2 bulb: their points never escape (skipped for the Buddhabrot). */
function inMainBulbs(x: number, y: number): boolean {
  const y2 = y * y;
  const q = (x - 0.25) * (x - 0.25) + y2;
  return q * (q + (x - 0.25)) <= 0.25 * y2 || (x + 1) * (x + 1) + y2 <= 0.0625;
}

/** Plays random orbits into the density histogram; a step is one iteration. */
export class BuddhaJob extends DensityJob {
  private readonly orbit: Float64Array;

  constructor(params: Params, colorShift: number, w: number, h: number, from?: DensityJob, maxPoints = Infinity) {
    // Most samples escape at once or land far from a zoomed view: allow more steps per hit.
    super(params, colorShift, w, h, from, maxPoints, 400);
    this.orbit = new Float64Array(2 * params.buddhaIter);
  }

  protected quality(p: Params): number {
    return p.orbitQuality;
  }

  protected gamma(p: Params): number {
    return p.orbitGamma;
  }

  geometry(q: Params): string {
    return JSON.stringify([q.attractor, q.buddhaIter, q.buddhaMin]);
  }

  protected play(deadline: number): void {
    const p = this.params;
    const anti = p.attractor === ANTI_BUDDHA;
    const maxIter = p.buddhaIter;
    const minLen = Math.min(p.buddhaMin, maxIter);
    const orbit = this.orbit;
    const logMax = Math.log(maxIter + 1);
    while (!this.finished && performance.now() < deadline) {
      const budget = Math.min(this.cap, this.next + 200_000);
      while (this.next < budget) {
        const cx = RE_MIN + Math.random() * (RE_MAX - RE_MIN);
        const cy = Math.random() * IM_MAX; // mirrored below: the set is symmetric
        if (!anti && inMainBulbs(cx, cy)) {
          this.next++;
          continue;
        }
        let x = 0;
        let y = 0;
        let n = 0;
        let escaped = false;
        for (; n < maxIter; n++) {
          const nx = x * x - y * y + cx;
          y = 2 * x * y + cy;
          x = nx;
          orbit[2 * n] = x;
          orbit[2 * n + 1] = y;
          if (x * x + y * y > 4) {
            escaped = true;
            n++;
            break;
          }
        }
        this.next += n;
        if (escaped === anti || n < minLen) continue;
        const t = Math.log(n + 1) / logMax;
        // The escaping point itself is far outside: draw the orbit up to it.
        const last = escaped ? n - 1 : n;
        for (let i = 0; i < last; i++) {
          const re = orbit[2 * i];
          const im = orbit[2 * i + 1];
          const wy = 0.5 - K * (re - RE0);
          this.plot(0.5 + K * im, wy, t);
          this.plot(0.5 - K * im, wy, t);
        }
      }
    }
  }
}
