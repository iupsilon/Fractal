/**
 * Tilings and geometric fractals drawn as vector geometry on the 2D canvas:
 * - Penrose P3 rhombus tiling from the pentagrid method (aperiodic);
 * - Apollonian gasket (Descartes circle packing), dimension ≈ 1.3057;
 * - regular hyperbolic tilings {p,q} in the Poincaré disk, built by reflections across
 *   geodesic edges.
 * All geometry is produced in the unit square and mapped with the same view transform as
 * curves, so pan/zoom/rotation work.
 */
import { BaseCanvasJob } from './canvasJob';
import { paletteCss } from './curveRenderer';
import { t } from './i18n';
import type { Params } from './params';

export interface Rhombus {
  /** Flat [x0,y0,x1,y1,x2,y2,x3,y3] in the unit square. */
  pts: Float32Array;
  /** Colour index 0…1 (based on the edge pair / orientation). */
  t: number;
}

export interface Circle {
  x: number;
  y: number;
  r: number;
  /** Colour index 0…1 (nesting depth / curvature). */
  t: number;
}

export interface Edge {
  /** Sampled polyline in the unit square (arcs for hyperbolic geodesics). */
  pts: Float32Array;
  t: number;
}

/** Penrose P3 rhombus tiling via the pentagrid (De Bruijn) method. */
export function penroseRhombi(depth: number): Rhombus[] {
  const level = Math.max(1, Math.min(8, depth));
  const n = level + 4; // grid lines -n…n per family
  const R = 0.9 + level * 0.42; // half-size of the square patch in primal coordinates
  const offs = [0.113, 0.371, 0.587, 0.743, 0.891];
  const angles = Array.from({ length: 5 }, (_, j) => (j * Math.PI) / 5);
  const nx = angles.map((a) => Math.cos(a));
  const ny = angles.map((a) => Math.sin(a));
  const tx = angles.map((a) => -Math.sin(a));
  const ty = angles.map((a) => Math.cos(a));
  type FaceCoord = { x: number; y: number };
  const raw: { pts: Float64Array; t: number }[] = [];
  for (let i = 0; i < 5; i++) {
    for (let j = i + 1; j < 5; j++) {
      const det = nx[i] * ny[j] - nx[j] * ny[i];
      if (Math.abs(det) < 1e-9) continue;
      const thin = j - i === 1 || j - i === 4;
      const col = thin ? 0.22 : 0.72;
      for (let ki = -n; ki <= n; ki++) {
        const di = ki + offs[i];
        for (let kj = -n; kj <= n; kj++) {
          const dj = kj + offs[j];
          const x = (di * ny[j] - dj * ny[i]) / det;
          const y = (nx[i] * dj - nx[j] * di) / det;
          if (Math.abs(x) > R || Math.abs(y) > R) continue;
          // Cell indices of the pentagrid cells around this crossing. The two crossing
          // families take the cell just below their line (ki−1, kj−1) plus the four
          // combinations; the remaining families are read at the crossing point.
          const m = new Array<number>(5);
          for (let l = 0; l < 5; l++) {
            m[l] = l === i ? ki - 1 : l === j ? kj - 1 : Math.floor(x * nx[l] + y * ny[l] - offs[l]);
          }
          const dual = (mm: number[]): FaceCoord => {
            let px = 0;
            let py = 0;
            for (let l = 0; l < 5; l++) {
              px += mm[l] * tx[l];
              py += mm[l] * ty[l];
            }
            return { x: px, y: py };
          };
          const p0 = dual(m);
          const mi = m.slice();
          mi[i]++;
          const mj = m.slice();
          mj[j]++;
          const mij = m.slice();
          mij[i]++;
          mij[j]++;
          const p1 = dual(mi);
          const p2 = dual(mij);
          const p3 = dual(mj);
          raw.push({
            pts: new Float64Array([p0.x, p0.y, p1.x, p1.y, p2.x, p2.y, p3.x, p3.y]),
            t: col,
          });
        }
      }
    }
  }
  // Normalise into the unit square (centred), preserving aspect ratio.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const r of raw) {
    for (let i = 0; i < 8; i += 2) {
      minX = Math.min(minX, r.pts[i]);
      maxX = Math.max(maxX, r.pts[i]);
      minY = Math.min(minY, r.pts[i + 1]);
      maxY = Math.max(maxY, r.pts[i + 1]);
    }
  }
  const k = 1 / Math.max(maxX - minX, maxY - minY, 1e-9);
  const ox = 0.5 - ((minX + maxX) / 2) * k;
  const oy = 0.5 - ((minY + maxY) / 2) * k;
  return raw.map((r) => {
    const out = new Float32Array(8);
    for (let i = 0; i < 8; i += 2) {
      out[i] = r.pts[i] * k + ox;
      out[i + 1] = r.pts[i + 1] * k + oy;
    }
    return { pts: out, t: r.t };
  });
}

/** Apollonian gasket inside the unit disk; returns disks filled from largest to smallest. */
export function apollonianCircles(depth: number): Circle[] {
  const d = Math.max(1, Math.min(8, depth));
  const kInner = 1 + 2 / Math.sqrt(3);
  const rInner = 1 / kInner;
  const dCenter = 1 - rInner;
  type C = { x: number; y: number; k: number };
  const outer: C = { x: 0, y: 0, k: -1 };
  const inner: C[] = [0, 1, 2].map((i) => ({
    x: dCenter * Math.cos((2 * i * Math.PI) / 3),
    y: dCenter * Math.sin((2 * i * Math.PI) / 3),
    k: kInner,
  }));
  const all: { x: number; y: number; k: number; depth: number }[] = [
    { ...outer, depth: 0 },
    ...inner.map((c) => ({ ...c, depth: 1 })),
  ];
  const minR = 5e-4;
  const solveCenter = (a: C, b: C, c: C, k4: number): [number, number] => {
    const r4 = 1 / k4;
    const r1 = 1 / a.k;
    const r2 = 1 / b.k;
    const r3 = 1 / c.k;
    const A1 = 2 * (b.x - a.x);
    const B1 = 2 * (b.y - a.y);
    const C1 = (r4 + r1) ** 2 - (r4 + r2) ** 2 - (a.x * a.x + a.y * a.y) + (b.x * b.x + b.y * b.y);
    const A2 = 2 * (c.x - a.x);
    const B2 = 2 * (c.y - a.y);
    const C2 = (r4 + r1) ** 2 - (r4 + r3) ** 2 - (a.x * a.x + a.y * a.y) + (c.x * c.x + c.y * c.y);
    const det = A1 * B2 - A2 * B1;
    if (Math.abs(det) < 1e-12) return [NaN, NaN];
    // Equations are A·x + B·y = C.
    return [(C1 * B2 - C2 * B1) / det, (A1 * C2 - A2 * C1) / det];
  };
  // Each triple of mutually tangent circles has two Descartes solutions: one is the circle
  // we came from (`avoidK`), the other is the new gap circle.
  const visit = (a: C, b: C, c: C, avoidK: number, dep: number) => {
    if (dep > d) return;
    const sum = a.k + b.k + c.k;
    const prod = a.k * b.k + b.k * c.k + c.k * a.k;
    if (prod < 0) return;
    const root = 2 * Math.sqrt(prod);
    let k4 = sum + root;
    if (Math.abs(k4 - avoidK) < Math.abs(sum - root - avoidK)) k4 = sum - root;
    if (!(k4 > 0) || 1 / k4 < minR) return;
    const [x, y] = solveCenter(a, b, c, k4);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const r4 = 1 / k4;
    if (x * x + y * y > (1 - r4) ** 2 + 1e-6) return;
    const nc: C = { x, y, k: k4 };
    all.push({ ...nc, depth: dep });
    visit(a, b, nc, c.k, dep + 1);
    visit(a, nc, c, b.k, dep + 1);
    visit(nc, b, c, a.k, dep + 1);
  };
  // Four initial interstices: three between the outer circle and a pair of inner circles, plus
  // the central gap; the avoided solution is the remaining initial inner circle / the outer.
  visit(outer, inner[0], inner[1], inner[2].k, 2);
  visit(outer, inner[1], inner[2], inner[0].k, 2);
  visit(outer, inner[2], inner[0], inner[1].k, 2);
  visit(inner[0], inner[1], inner[2], outer.k, 2);
  // Outer first (background), then large to small so nested disks overwrite their parents.
  all.sort((a, b) => a.k - b.k);
  return all.map((c) => ({
    x: 0.5 + 0.47 * c.x,
    y: 0.5 + 0.47 * c.y,
    r: 0.47 / Math.abs(c.k),
    t: Math.min(1, c.depth / (d + 1)),
  }));
}

/**
 * Regular hyperbolic tiling {p,q} in the Poincaré disk, up to maxTiles polygons, as sampled
 * geodesic edge polylines in the unit square.
 */
export function hyperbolicEdges(p: number, q: number, maxTiles: number): Edge[] {
  const coshR = Math.cos(Math.PI / q) / Math.sin(Math.PI / p);
  if (!(coshR > 1)) return [];
  const R = Math.acosh(coshR);
  const r = Math.tanh(R / 2);
  const rot = (v: [number, number], a: number): [number, number] => [v[0] * Math.cos(a) - v[1] * Math.sin(a), v[0] * Math.sin(a) + v[1] * Math.cos(a)];
  const base: [number, number][] = [];
  for (let i = 0; i < p; i++) base.push(rot([r, 0], (2 * Math.PI * i) / p));
  // Reflection in the geodesic through two points of the disk (circle orthogonal to the unit circle).
  const reflect = (v: [number, number], a: [number, number], b: [number, number]): [number, number] => {
    const det = a[0] * b[1] - a[1] * b[0];
    if (Math.abs(det) < 1e-12) return v;
    const rhs1 = (a[0] * a[0] + a[1] * a[1] + 1) / 2;
    const rhs2 = (b[0] * b[0] + b[1] * b[1] + 1) / 2;
    const cx = (rhs1 * b[1] - rhs2 * a[1]) / det;
    const cy = (a[0] * rhs2 - b[0] * rhs1) / det;
    const rc2 = cx * cx + cy * cy - 1;
    const dx = v[0] - cx;
    const dy = v[1] - cy;
    const d2 = dx * dx + dy * dy;
    return [cx + (rc2 * dx) / d2, cy + (rc2 * dy) / d2];
  };
  const keyOf = (poly: [number, number][]) =>
    poly
      .map((v) => `${Math.round(v[0] * 2e4)},${Math.round(v[1] * 2e4)}`)
      .sort()
      .join('|');
  const queue: { poly: [number, number][]; depth: number }[] = [{ poly: base, depth: 0 }];
  const seen = new Set<string>([keyOf(base)]);
  const edges = new Map<string, { a: [number, number]; b: [number, number]; depth: number }>();
  const limit = Math.max(1, maxTiles);
  let processed = 0;
  while (queue.length && processed < limit) {
    processed++;
    const { poly, depth } = queue.shift()!;
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % n];
      const ea = `${Math.round(a[0] * 2e4)},${Math.round(a[1] * 2e4)}`;
      const eb = `${Math.round(b[0] * 2e4)},${Math.round(b[1] * 2e4)}`;
      const ek = ea < eb ? `${ea}|${eb}` : `${eb}|${ea}`;
      if (!edges.has(ek)) edges.set(ek, { a, b, depth });
    }
    if (depth >= 14) continue;
    for (let i = 0; i < n; i++) {
      if (seen.size >= limit) break;
      const a = poly[i];
      const b = poly[(i + 1) % n];
      const np = poly.map((v) => reflect(v, a, b));
      const key = keyOf(np);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ poly: np, depth: depth + 1 });
    }
  }
  // Circle of an edge's geodesic, for arc sampling.
  const out: Edge[] = [];
  const maxDepth = Math.max(1, ...[...edges.values()].map((e) => e.depth));
  for (const e of edges.values()) {
    const { a, b } = e;
    const det = a[0] * b[1] - a[1] * b[0];
    let arc: [number, number][] = [a, b];
    if (Math.abs(det) > 1e-9) {
      const rhs1 = (a[0] * a[0] + a[1] * a[1] + 1) / 2;
      const rhs2 = (b[0] * b[0] + b[1] * b[1] + 1) / 2;
      const cx = (rhs1 * b[1] - rhs2 * a[1]) / det;
      const cy = (a[0] * rhs2 - b[0] * rhs1) / det;
      const rc = Math.sqrt(Math.max(0, cx * cx + cy * cy - 1));
      if (rc > 1e-6) {
        const a1 = Math.atan2(a[1] - cy, a[0] - cx);
        const a2 = Math.atan2(b[1] - cy, b[0] - cx);
        let da = a2 - a1;
        while (da > Math.PI) da -= 2 * Math.PI;
        while (da < -Math.PI) da += 2 * Math.PI;
        let mid = a1 + da / 2;
        let mx = cx + rc * Math.cos(mid);
        let my = cy + rc * Math.sin(mid);
        if (mx * mx + my * my > 1) {
          da += da > 0 ? -2 * Math.PI : 2 * Math.PI;
          mid = a1 + da / 2;
          mx = cx + rc * Math.cos(mid);
          my = cy + rc * Math.sin(mid);
        }
        const steps = 10;
        arc = [];
        for (let s = 0; s <= steps; s++) {
          const ang = a1 + (da * s) / steps;
          arc.push([cx + rc * Math.cos(ang), cy + rc * Math.sin(ang)]);
        }
      }
    }
    const pts2 = new Float32Array(arc.length * 2);
    arc.forEach((v, i) => {
      pts2[2 * i] = 0.5 + 0.47 * v[0];
      pts2[2 * i + 1] = 0.5 + 0.47 * v[1];
    });
    out.push({ pts: pts2, t: Math.min(1, e.depth / maxDepth) });
  }
  return out;
}

export interface TilingGeometry {
  kind: 'rhombi' | 'circles' | 'edges';
  rhombi?: Rhombus[];
  circles?: Circle[];
  edges?: Edge[];
}

/** Builds the geometry of a named tiling at a depth/level. */
export function buildTiling(name: string, depth: number): TilingGeometry {
  if (name === 'Apollonio') return { kind: 'circles', circles: apollonianCircles(depth) };
  const m = /{(\d+),(\d+)}/.exec(name);
  if (m) {
    const p = Number(m[1]);
    const q = Number(m[2]);
    const maxTiles = Math.round(8 + depth * depth * 10);
    return { kind: 'edges', edges: hyperbolicEdges(p, q, maxTiles) };
  }
  return { kind: 'rhombi', rhombi: penroseRhombi(depth) };
}

/** World→pixel transform matching curveRenderer.applyView (kept local to avoid exporting it). */
function applyView(ctx: CanvasRenderingContext2D, w: number, h: number, p: Params): number {
  const k = h / (2 * p.scale);
  ctx.setTransform(k, 0, 0, -k, w / 2, h / 2);
  ctx.rotate((-p.rotation * Math.PI) / 180);
  ctx.translate(-(p.centerX + p.centerXLo), -(p.centerY + p.centerYLo));
  return k;
}

export class TilingJob extends BaseCanvasJob {
  private readonly geo: TilingGeometry;
  private pos = 0;
  private total = 0;
  private begun = false;

  constructor(p: Params, colorShift: number, w: number, h: number) {
    super(p, colorShift, w, h);
    this.geo = buildTiling(p.tiling, p.tilingDepth);
    this.total =
      this.geo.kind === 'rhombi' ? this.geo.rhombi!.length : this.geo.kind === 'circles' ? this.geo.circles!.length : this.geo.edges!.length;
    this.info = `${this.total.toLocaleString()} ${t(this.geo.kind === 'rhombi' ? 'rombi' : this.geo.kind === 'circles' ? 'cerchi' : 'lati')}`;
  }

  private begin(ctx: CanvasRenderingContext2D): void {
    const p = this.params;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.fillStyle = `rgb(${p.interior.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(' ')})`;
    ctx.fillRect(0, 0, this.w, this.h);
    applyView(ctx, this.w, this.h, p);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    this.begun = true;
  }

  step(ctx: CanvasRenderingContext2D, ms: number): void {
    if (!this.begun) this.begin(ctx);
    const t0 = performance.now();
    const p = this.params;
    const shift = this.colorShift;
    const k = this.h / (2 * p.scale);
    if (this.geo.kind === 'rhombi') {
      const list = this.geo.rhombi!;
      while (this.pos < list.length && (this.pos < 1 || performance.now() - t0 < ms)) {
        const f = list[this.pos++];
        const col = paletteCss(p, f.t * p.colorFreq + p.colorOffset + shift);
        ctx.beginPath();
        ctx.moveTo(f.pts[0], f.pts[1]);
        for (let i = 2; i < f.pts.length; i += 2) ctx.lineTo(f.pts[i], f.pts[i + 1]);
        ctx.closePath();
        ctx.fillStyle = col;
        ctx.fill();
        ctx.lineWidth = 1.2 / k;
        ctx.strokeStyle = paletteCss(p, f.t * p.colorFreq + 0.5 + p.colorOffset + shift);
        ctx.stroke();
      }
    } else if (this.geo.kind === 'circles') {
      const list = this.geo.circles!;
      while (this.pos < list.length && (this.pos < 1 || performance.now() - t0 < ms)) {
        const c = list[this.pos++];
        ctx.beginPath();
        ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
        ctx.fillStyle = paletteCss(p, c.t * p.colorFreq * 1.5 + p.colorOffset + shift);
        ctx.fill();
      }
    } else {
      const list = this.geo.edges!;
      const lw = Math.max(1 / k, p.lineWidth * 0.012);
      ctx.lineCap = 'round';
      while (this.pos < list.length && (this.pos < 1 || performance.now() - t0 < ms)) {
        const e = list[this.pos++];
        ctx.beginPath();
        ctx.moveTo(e.pts[0], e.pts[1]);
        for (let i = 2; i < e.pts.length; i += 2) ctx.lineTo(e.pts[i], e.pts[i + 1]);
        const col = paletteCss(p, e.t * p.colorFreq * 2 + p.colorOffset + shift);
        if (p.glow) {
          ctx.globalAlpha = 0.22;
          ctx.lineWidth = lw * 3.2;
          ctx.strokeStyle = col;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }
        ctx.lineWidth = lw;
        ctx.strokeStyle = col;
        ctx.stroke();
      }
    }
    this.progress = this.total ? this.pos / this.total : 1;
    if (this.pos >= this.total) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      this.finish();
    }
  }
}
