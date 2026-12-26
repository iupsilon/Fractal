/** Picks the CPU-drawn canvas job for the new 2D families. */
import { AutomataJob } from './automata';
import type { BaseCanvasJob } from './canvasJob';
import { GrowthJob } from './dla';
import { NoiseJob } from './noise';
import { AUTOMATA, DLA, NOISE, TILINGS, type Params } from './params';
import { TilingJob } from './tilings';

export type CanvasFamilyJob = AutomataJob | TilingJob | NoiseJob | GrowthJob;

/** True when `family` is rendered by one of the new BaseCanvasJob families. */
export function makeCanvasJob(p: Params, colorShift: number, w: number, h: number): CanvasFamilyJob | null {
  if (p.family === AUTOMATA) return new AutomataJob(p, colorShift, w, h);
  if (p.family === TILINGS) return new TilingJob(p, colorShift, w, h);
  if (p.family === NOISE) return new NoiseJob(p, colorShift, w, h);
  if (p.family === DLA) return new GrowthJob(p, colorShift, w, h);
  return null;
}

export type { BaseCanvasJob };
