/** Picks the density source for the params (IFS, strange attractor or Buddhabrot). */
import { AttractorJob, attractorShape, attrParams } from './attractors';
import { BuddhaJob, isBuddha } from './buddhabrot';
import type { DensityJob } from './density';
import { ifsShape, IfsJob } from './ifs';
import { NATURE, type Params } from './params';

export function makeDensityJob(p: Params, colorShift: number, w: number, h: number, from?: DensityJob, maxPoints = Infinity): DensityJob {
  if (p.family === NATURE) return new IfsJob(ifsShape(p.ifs, p.flameSeed), p, colorShift, w, h, from, maxPoints);
  if (isBuddha(p.attractor)) return new BuddhaJob(p, colorShift, w, h, from, maxPoints);
  return new AttractorJob(attractorShape(p.attractor, attrParams(p)), p, colorShift, w, h, from, maxPoints);
}
