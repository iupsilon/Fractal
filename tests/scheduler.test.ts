import { describe, expect, it } from 'vitest';
import { FRACTAL_TYPES, createDefaultParams, type Params } from '../src/params';
import { RenderJob, planTiles, tileCost, tileSizeFor, type Tile } from '../src/scheduler';

const params = (patch: Partial<Params> = {}): Params =>
  Object.assign(createDefaultParams(), { autoIter: false }, patch);
const tile = (patch: Partial<Tile> = {}): Tile => ({ x: 0, y: 0, w: 64, h: 64, samples: 1, ...patch });

describe('tileCost', () => {
  it('grows with area, samples squared and iterations', () => {
    const p = params();
    const base = tileCost(tile(), p);
    expect(tileCost(tile({ w: 128 }), p)).toBe(base * 2);
    expect(tileCost(tile({ h: 32 }), p)).toBe(base / 2);
    expect(tileCost(tile({ samples: 2 }), p)).toBe(base * 4);
    expect(tileCost(tile(), params({ maxIter: 1000 }))).toBe(base * 2);
  });

  it('weights expensive formulas', () => {
    const base = tileCost(tile(), params());
    expect(tileCost(tile(), params({ type: FRACTAL_TYPES.Newton }))).toBe(base * 3);
    expect(tileCost(tile(), params({ type: FRACTAL_TYPES['Magnet I'] }))).toBe(base * 2);
    expect(tileCost(tile(), params({ type: FRACTAL_TYPES['Seno (c·sin z)'] }))).toBe(base * 2);
    expect(tileCost(tile(), params({ light: 1 }))).toBeCloseTo(base * 1.4);
  });

  it('makes deep views more expensive than plain ones', () => {
    const plain = tileCost(tile(), params({ scale: 1.3 }));
    const deep = tileCost(tile(), params({ scale: 1e-40 }));
    expect(deep).toBeGreaterThan(plain);
  });
});

describe('tileSizeFor', () => {
  it('uses smaller tiles as the work per pixel grows', () => {
    expect(tileSizeFor(params({ maxIter: 100 }), 1)).toBe(256);
    expect(tileSizeFor(params({ maxIter: 5000 }), 1)).toBe(128);
    expect(tileSizeFor(params({ maxIter: 5000 }), 4)).toBeLessThan(128);
    expect(tileSizeFor(params({ type: FRACTAL_TYPES.Newton, maxIter: 10_000 }), 4)).toBeLessThanOrEqual(32);
  });
});

describe('planTiles', () => {
  it('covers every pixel exactly once', () => {
    const tiles = planTiles(100, 60, 32, [1]);
    const seen = new Uint8Array(100 * 60);
    for (const t of tiles) {
      expect(t.w).toBeGreaterThan(0);
      expect(t.h).toBeGreaterThan(0);
      expect(t.x + t.w).toBeLessThanOrEqual(100);
      expect(t.y + t.h).toBeLessThanOrEqual(60);
      for (let y = t.y; y < t.y + t.h; y++) {
        for (let x = t.x; x < t.x + t.w; x++) seen[y * 100 + x]++;
      }
    }
    expect(seen.every((n) => n === 1)).toBe(true);
  });

  it('starts from the tile nearest the centre', () => {
    const tiles = planTiles(100, 60, 32, [1]);
    const d = (t: Tile) => Math.hypot(t.x + t.w / 2 - 50, t.y + t.h / 2 - 30);
    const min = Math.min(...tiles.map(d));
    expect(d(tiles[0])).toBe(min);
  });

  it('repeats the grid for each pass with its sample count', () => {
    const one = planTiles(64, 64, 32, [1]);
    const two = planTiles(64, 64, 32, [1, 2]);
    expect(two).toHaveLength(one.length * 2);
    expect(two.slice(0, one.length).every((t) => t.samples === 1)).toBe(true);
    expect(two.slice(one.length).every((t) => t.samples === 2)).toBe(true);
  });
});

describe('RenderJob', () => {
  it('hands tiles out in order and reports progress', () => {
    const tiles = planTiles(32, 32, 16, [1]);
    const job = new RenderJob(tiles, params(), 0);
    expect(job.done).toBe(false);
    expect(job.progress).toBe(0);
    for (let i = 0; i < tiles.length; i++) expect(job.take()).toBe(tiles[i]);
    expect(job.done).toBe(true);
    expect(job.progress).toBe(1);
    expect(job.take()).toBeUndefined();
  });

  it('detects the one-sample preview pass', () => {
    expect(new RenderJob(planTiles(32, 32, 16, [1, 2]), params(), 0).previewed).toBe(true);
    expect(new RenderJob(planTiles(32, 32, 16, [2]), params(), 0).previewed).toBe(false);
  });
});
