import { describe, expect, it } from 'vitest';
import { elementaryRow, lifeStep, ruleOf } from '../src/automata';
import { GrowthSim } from '../src/dla';
import { deepCapable, doubleFloatCapable } from '../src/deep';
import { describe as describeImage } from '../src/gallery';
import { hashFromParams, paramsFromHash } from '../src/link';
import { fbm, gradientNoise, noiseSettings, noiseValue } from '../src/noise';
import {
  AUTOMATA_NAMES,
  DLA,
  FRACTAL_TYPES,
  NOISE,
  THREE_D,
  createDefaultParams,
  restoreParams,
} from '../src/params';
import { mulberry32 } from '../src/rng';
import { apollonianCircles, buildTiling, hyperbolicEdges, penroseRhombi } from '../src/tilings';

describe('deterministic random numbers', () => {
  it('same seed gives the same sequence in [0, 1)', () => {
    const a = mulberry32(1234);
    const b = mulberry32(1234);
    for (let i = 0; i < 20; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
    expect(mulberry32(1)()).not.toBe(mulberry32(2)());
  });
});

describe('cellular automata', () => {
  it('elementary rules use the 3-cell neighbourhood', () => {
    const row = new Uint8Array(5);
    row[2] = 1;
    const out = new Uint8Array(5);
    elementaryRow(row, 30, out);
    // Rule 30 for 001, 011, 100… neighbourhoods: isolated cell grows to the right and lower-left.
    expect([...out]).toEqual([0, 1, 1, 1, 0]);
    elementaryRow(row, 90, out);
    expect([...out]).toEqual([0, 1, 0, 1, 0]);
  });

  it('ruleOf reads presets and custom rules', () => {
    const p = createDefaultParams();
    p.automaton = 'Regola 110';
    expect(ruleOf(p)).toBe(110);
    p.automaton = 'Regola personalizzata';
    p.caRule = 45;
    expect(ruleOf(p)).toBe(45);
    expect(new Set(AUTOMATA_NAMES).size).toBe(AUTOMATA_NAMES.length);
  });

  it('Game of Life blinker oscillates', () => {
    const w = 5;
    const h = 5;
    const cur = new Uint8Array(w * h);
    for (let x = 1; x <= 3; x++) cur[2 * w + x] = 1;
    const next = new Uint8Array(w * h);
    lifeStep(cur, next, w, h, [3]);
    expect(next[1 * w + 2]).toBe(1);
    expect(next[2 * w + 2]).toBe(1);
    expect(next[3 * w + 2]).toBe(1);
    expect(next[2 * w + 1]).toBe(0);
    expect(next[2 * w + 3]).toBe(0);
    lifeStep(next, cur, w, h, [3]);
    expect([...cur]).toEqual([...new Uint8Array(w * h).map((_, i) => (i === 2 * w + 1 || i === 2 * w + 2 || i === 2 * w + 3 ? 1 : 0))]);
  });
});

describe('growth models', () => {
  it('DLA grows connected and deterministic', () => {
    const a = new GrowthSim(80, 120, 7, 'DLA');
    const b = new GrowthSim(80, 120, 7, 'DLA');
    for (let i = 0; i < 200 && a.alive < a.target && !a.saturated; i++) a.stepDLA(5000);
    for (let i = 0; i < 200 && b.alive < b.target && !b.saturated; i++) b.stepDLA(5000);
    expect(a.alive).toBeGreaterThan(3);
    expect(a.alive).toBe(b.alive);
    expect([...a.grid]).toEqual([...b.grid]);
    expect(a.radius).toBeGreaterThan(0);
  });

  it('Eden fills compact cells from the seed', () => {
    const a = new GrowthSim(60, 400, 3, 'Eden');
    const b = new GrowthSim(60, 400, 3, 'Eden');
    while (a.alive < 400) a.stepEden(500);
    while (b.alive < 400) b.stepEden(500);
    expect(a.alive).toBe(400);
    expect([...a.grid]).toEqual([...b.grid]);
    // Compact: all cells within a small radius of the centre.
    expect(a.radius).toBeLessThan(20);
  });

  it('DLA reports saturation when a small grid fills up', () => {
    const s = new GrowthSim(40, 5000, 11, 'DLA');
    for (let i = 0; i < 10000 && !s.saturated; i++) s.stepDLA(5000);
    expect(s.saturated).toBe(true);
    expect(s.alive).toBeLessThan(s.target);
  });
});

describe('tilings and geometry', () => {
  it('Penrose P3 produces rhombi in the unit square', () => {
    const rhombi = penroseRhombi(2);
    expect(rhombi.length).toBeGreaterThan(20);
    for (const r of rhombi) {
      expect(r.pts.length).toBe(8); // 4 corners
      for (const v of r.pts) {
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(-1e-3);
        expect(v).toBeLessThanOrEqual(1 + 1e-3);
      }
    }
  });

  it('Apollonian gasket produces tangent disks inside the outer circle', () => {
    const circles = apollonianCircles(3);
    expect(circles.length).toBeGreaterThan(10);
    for (const c of circles) {
      expect(c.r).toBeGreaterThan(0);
      expect(Math.hypot(c.x - 0.5, c.y - 0.5) + c.r).toBeLessThanOrEqual(0.475);
    }
  });

  it('hyperbolic {7,3}, {5,4} and {8,3} build geodesic edges in the disk', () => {
    for (const [p, q] of [
      [7, 3],
      [5, 4],
      [8, 3],
    ]) {
      const edges = hyperbolicEdges(p, q, 25);
      expect(edges.length).toBeGreaterThan(50);
      for (const e of edges) {
        expect(e.pts.length).toBeGreaterThanOrEqual(4);
        expect(e.pts.length % 2).toBe(0);
        for (const v of e.pts) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }
    }
    expect(buildTiling('Iperbolica {7,3}', 1).kind).toBe('edges');
    expect(buildTiling('Iperbolica {5,4}', 1).kind).toBe('edges');
    expect(buildTiling('Iperbolica {8,3}', 1).kind).toBe('edges');
    expect(buildTiling('Apollonio', 1).kind).toBe('circles');
    expect(buildTiling('Penrose P3', 1).kind).toBe('rhombi');
  });

  it('Penrose rhombi have positive area', () => {
    for (const r of penroseRhombi(3)) {
      // Shoelace area of the 4-corner polygon (pairs x,y in pts).
      let area = 0;
      for (let i = 0; i < r.pts.length; i += 2) {
        const j = (i + 2) % r.pts.length;
        area += r.pts[i] * r.pts[j + 1] - r.pts[j] * r.pts[i + 1];
      }
      expect(Math.abs(area / 2)).toBeGreaterThan(1e-5);
    }
  });
});

describe('fractal noise', () => {
  const s = { octaves: 4, lacunarity: 2, gain: 0.5, warp: 0.7, seed: 42 };

  it('gradient noise is deterministic, bounded and smooth', () => {
    const a = gradientNoise(1.25, -0.7, 9);
    expect(a).toBe(gradientNoise(1.25, -0.7, 9));
    expect(Math.abs(a)).toBeLessThan(1.2);
    expect(Math.abs(gradientNoise(1.2501, -0.7, 9) - a)).toBeLessThan(0.01);
    expect(gradientNoise(1.25, -0.7, 10)).not.toBe(a);
  });

  it('fBm stays in range and every mode is deterministic in [0, 1]', () => {
    expect(Math.abs(fbm(0.3, 0.8, s))).toBeLessThanOrEqual(1);
    for (const mode of ['Nuvole (fBm)', 'Montagne (ridged)', 'Turbolenza', 'Dominio deformato', 'Vene di legno']) {
      const v = noiseValue(mode, 1.3, -2.1, s);
      expect(v).toBe(noiseValue(mode, 1.3, -2.1, s));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(1);
    }
  });

  it('noise settings read the seed from the params', () => {
    const p = createDefaultParams();
    p.patternSeed = 77;
    expect(noiseSettings(p).seed).toBe(77);
  });
});

describe('params and sharing of the new families', () => {
  it('sanitises the new family parameters', () => {
    const p = createDefaultParams();
    restoreParams(p, {
      family: THREE_D,
      shape3d: 'Mandelbox',
      shapeScale: 99,
      detail3d: 1000,
      pitch: 200,
      automaton: 'Regola personalizzata',
      caRule: 999,
      noiseMode: 'Turbolenza',
      tiling: 'Apollonio',
      growth: 'Eden',
      growthParticles: 10,
      scale: 0.01,
    });
    expect(p.family).toBe(THREE_D);
    expect(p.shape3d).toBe('Mandelbox');
    expect(p.shapeScale).toBe(-1.2);
    expect(p.detail3d).toBe(200);
    expect(p.pitch).toBe(85);
    expect(p.caRule).toBe(255);
    expect(p.noiseMode).toBe('Turbolenza');
    expect(p.tiling).toBe('Apollonio');
    expect(p.growth).toBe('Eden');
    expect(p.growthParticles).toBe(500);
    expect(p.scale).toBeGreaterThanOrEqual(0.25);
  });

  it('caps shape iterations and growth particles per mode', () => {
    const p = createDefaultParams();
    restoreParams(p, { family: THREE_D, shape3d: 'Menger', shapeIter: 16 });
    expect(p.shapeIter).toBe(10);
    restoreParams(p, { shape3d: 'Mandelbulb', shapeIter: 16 });
    expect(p.shapeIter).toBe(16);
    restoreParams(p, { family: DLA, growth: 'DLA', growthParticles: 150000 });
    expect(p.growthParticles).toBe(8000);
    restoreParams(p, { growth: 'Eden', growthParticles: 150000 });
    expect(p.growthParticles).toBe(150000);
  });

  it('shares the new family parameters through links', () => {
    const p = createDefaultParams();
    p.family = NOISE;
    p.noiseMode = 'Vene di legno';
    p.patternSeed = 1234;
    p.scale = 0.5;
    const link = hashFromParams(p);
    const restored = createDefaultParams();
    restoreParams(restored, { ...createDefaultParams(), ...paramsFromHash(link) });
    expect(restored.family).toBe(NOISE);
    expect(restored.noiseMode).toBe('Vene di legno');
    expect(restored.patternSeed).toBe(1234);
    expect(restored.scale).toBe(0.5);
  });

  it('deep paths match the complex types', () => {
    const p = createDefaultParams();
    p.type = FRACTAL_TYPES['Razionale (z² + c/z)'];
    expect(deepCapable(p)).toBe(false);
    expect(doubleFloatCapable(p)).toBe(false);
    p.type = FRACTAL_TYPES.Householder;
    expect(deepCapable(p)).toBe(false);
    expect(doubleFloatCapable(p)).toBe(true);
  });

  it('describes the new families for the gallery and file names', () => {
    const p = createDefaultParams();
    p.family = 4;
    p.shape3d = 'Menger';
    expect(describeImage(p)).toBe('Menger');
    p.family = 7;
    p.noiseMode = 'Turbolenza';
    expect(describeImage(p)).toBe('Turbolenza');
    expect(FRACTAL_TYPES.Householder).toBe(19);
    expect(FRACTAL_TYPES['Razionale (z² + c/z)']).toBe(18);
  });
});
