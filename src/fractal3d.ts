/**
 * Raymarched 3D fractals on their own WebGL2 canvas: Mandelbulb, Mandelbox, Menger sponge and
 * quaternion Julia sets. The camera orbits the origin: rotation = yaw, pitch = elevation,
 * scale = camera distance (wheel/pinch zooms, drag orbits).
 */
import fragSrc from './shaders/fractal3d.frag.glsl?raw';
import vertSrc from './shaders/fullscreen.vert.glsl?raw';
import { t } from './i18n';
import { SHAPES_3D, THREE_D, type Params } from './params';

const MAX_SHAPE = SHAPES_3D.length - 1;

function shapeIndex(name: string): number {
  const i = SHAPES_3D.indexOf(name as (typeof SHAPES_3D)[number]);
  return i < 0 ? 0 : Math.min(MAX_SHAPE, i);
}

/** Framing distance per shape (world units at scale 1): the Mandelbox is larger than the rest. */
const DISTANCE_FACTOR: Record<string, number> = {
  Mandelbox: 12,
};

/** Camera distance from the origin in world units. */
export function cameraDistance3D(p: Pick<Params, 'shape3d' | 'scale'>): number {
  return (DISTANCE_FACTOR[p.shape3d] ?? 3.2) * p.scale;
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(t('Errore di compilazione shader:\n{log}', { log: gl.getShaderInfoLog(s) ?? '' }));
  }
  return s;
}

function link(gl: WebGL2RenderingContext, vs: WebGLShader, fs: WebGLShader): WebGLProgram {
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(t('Errore di link del programma:\n{log}', { log: gl.getProgramInfoLog(prog) ?? '' }));
  }
  return prog;
}

export class Fractal3D {
  readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly loc = new Map<string, WebGLUniformLocation | null>();

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error(t('WebGL2 non disponibile in questo browser.'));
    this.gl = gl;
    this.program = link(gl, compile(gl, gl.VERTEX_SHADER, vertSrc), compile(gl, gl.FRAGMENT_SHADER, fragSrc));
    this.vao = gl.createVertexArray()!;
  }

  private u(name: string): WebGLUniformLocation | null {
    if (!this.loc.has(name)) this.loc.set(name, this.gl.getUniformLocation(this.program, name));
    return this.loc.get(name)!;
  }

  /**
   * Renders one frame of the current view. `view` renders a tile of a full-resolution image
   * instead of the canvas-sized screen view: `x`,`y` is the bottom-origin WebGL pixel offset
   * (for a tile-sized canvas), while `viewport` selects a rectangle of the full canvas (for
   * progressive tiles drawn directly into the screen canvas).
   */
  draw(
    p: Params,
    colorShift: number,
    view?: { width: number; height: number; x: number; y: number; viewport?: [number, number, number, number] },
  ): void {
    const gl = this.gl;
    const w = Math.max(1, this.canvas.width);
    const h = Math.max(1, this.canvas.height);
    const vp = view?.viewport ?? [0, 0, w, h];
    gl.viewport(vp[0], vp[1], vp[2], vp[3]);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(this.u('u_resolution'), view ? view.width : w, view ? view.height : h);
    gl.uniform2f(this.u('u_offset'), view ? view.x : 0, view ? view.y : 0);
    gl.uniform3fv(this.u('u_palA'), p.palA);
    gl.uniform3fv(this.u('u_palB'), p.palB);
    gl.uniform3fv(this.u('u_palC'), p.palC);
    gl.uniform3fv(this.u('u_palD'), p.palD);
    gl.uniform3fv(this.u('u_interior'), p.interior);
    gl.uniform1f(this.u('u_colorFreq'), p.colorFreq);
    gl.uniform1f(this.u('u_colorOffset'), p.colorOffset + colorShift);
    gl.uniform1f(this.u('u_yaw'), (p.rotation * Math.PI) / 180);
    gl.uniform1f(this.u('u_pitch'), (p.pitch * Math.PI) / 180);
    gl.uniform1f(this.u('u_distance'), cameraDistance3D(p));
    gl.uniform1i(this.u('u_shape'), shapeIndex(p.shape3d));
    gl.uniform1f(this.u('u_scaleParam'), p.shapeScale);
    gl.uniform1i(this.u('u_iter'), pageIter(p.shapeIter, p.shape3d));
    gl.uniform1i(this.u('u_steps'), Math.max(8, Math.round(p.detail3d)));
    gl.uniform4f(this.u('u_quatC'), p.quatCx, p.quatCy, p.quatCz, p.quatCw);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Blocks until the queued draw is complete (a 1-pixel readback forces driver sync). */
  sync(): void {
    const gl = this.gl;
    gl.finish();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }
}

/** Menger carving has 10 fold levels in the shader; escape-time shapes go to 16. */
function pageIter(n: number, shape: string): number {
  return shape === 'Menger' ? Math.min(n, 10) : Math.min(n, 16);
}

/** Side of the tiles used by progressive 3D screen rendering (keeps one GPU frame bounded). */
const VIEW_TILE_3D = 256;

/**
 * 3D view job: renders the view in bounded tiles into the screen canvas across frames, fencing
 * each tile with `gl.finish()` before reporting progress/completion. Pausing (Esc) stops between
 * tiles; elapsed time excludes pauses.
 */
export class Fractal3DJob {
  done = false;
  progress = 0;
  info: string;
  private readonly started = performance.now();
  private finishedAt = 0;
  private pausedAt = 0;
  private pausedTotal = 0;
  private startedTiles = false;
  private cols = 0;
  private rows = 0;
  private total = 0;
  private doneTiles = 0;
  private fullW = 1;
  private fullH = 1;
  constructor(
    readonly params: Params,
    readonly colorShift: number,
  ) {
    this.params = structuredClone(params);
    this.info = t(params.shape3d);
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
    const end = this.finishedAt || performance.now();
    return (end - this.started - this.pausedTotal) / 1000;
  }

  step(renderer: Fractal3D, budgetMs = 10): void {
    if (this.done || this.paused) return;
    const canvas = renderer.canvas;
    if (!this.startedTiles) {
      this.fullW = Math.max(1, canvas.width);
      this.fullH = Math.max(1, canvas.height);
      this.cols = Math.ceil(this.fullW / VIEW_TILE_3D);
      this.rows = Math.ceil(this.fullH / VIEW_TILE_3D);
      this.total = Math.max(1, this.cols * this.rows);
      this.startedTiles = true;
    }
    const t0 = performance.now();
    do {
      const idx = this.doneTiles;
      const tx = idx % this.cols;
      const ty = (idx / this.cols) | 0;
      const x = tx * VIEW_TILE_3D;
      const y = ty * VIEW_TILE_3D; // top-down tile row
      const tw = Math.min(VIEW_TILE_3D, this.fullW - x);
      const th = Math.min(VIEW_TILE_3D, this.fullH - y);
      const glY = this.fullH - (y + th);
      renderer.draw(this.params, this.colorShift, {
        width: this.fullW,
        height: this.fullH,
        x: 0,
        y: 0,
        viewport: [x, glY, tw, th],
      });
      renderer.sync();
      this.doneTiles++;
      this.progress = this.doneTiles / this.total;
      if (this.doneTiles >= this.total) {
        this.done = true;
        this.finishedAt = performance.now();
        break;
      }
    } while (performance.now() - t0 < budgetMs);
  }

  dispose(): void {}
}

/** Side of the GPU tile used by 3D export: bounded like a view tile for the GPU watchdog. */
const EXPORT_TILE_3D = 256;

/**
 * Renders a 3D view into a 2D canvas for HD export and gallery snapshots. Uses a temporary
 * WebGL2 context and renders in tiles, copying each into the output canvas and yielding between
 * tiles so the export can be cancelled; releases the context at the end (browsers limit live
 * contexts). Returns null when `opts.cancelled` becomes true.
 */
export async function render3DToCanvas(
  p: Params,
  colorShift: number,
  w: number,
  h: number,
  opts: { cancelled?: () => boolean; onProgress?: (progress: number) => void } = {},
): Promise<HTMLCanvasElement | null> {
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error(t('Il browser non riesce a creare un’immagine {w}×{h}.', { w, h }));
  const src = document.createElement('canvas');
  let lost = false;
  src.addEventListener('webglcontextlost', () => {
    lost = true;
  });
  const tile = Math.max(1, Math.min(EXPORT_TILE_3D, w, h));
  const tilesX = Math.ceil(w / tile);
  const tilesY = Math.ceil(h / tile);
  const total = tilesX * tilesY;
  let renderer: Fractal3D | null = null;
  try {
    const r = new Fractal3D(src);
    renderer = r;
    let done = 0;
    let lastYield = performance.now();
    for (let ty = 0; ty < tilesY; ty++) {
      for (let tx = 0; tx < tilesX; tx++) {
        if (opts.cancelled?.()) return null;
        if (lost || r.gl.isContextLost()) {
          throw new Error(t('La GPU si è resettata durante l’esportazione. Riprova.'));
        }
        const x = tx * tile;
        const y = ty * tile; // 2D canvas rows, top down
        const tw = Math.min(tile, w - x);
        const th = Math.min(tile, h - y);
        src.width = tw;
        src.height = th;
        // WebGL's gl_FragCoord y grows upwards: convert the top-down tile row to a bottom offset.
        r.draw(p, colorShift, { width: w, height: h, x, y: h - (y + th) });
        r.sync();
        if (lost || r.gl.isContextLost()) {
          throw new Error(t('La GPU si è resettata durante l’esportazione. Riprova.'));
        }
        ctx.drawImage(src, 0, 0, tw, th, x, y, tw, th);
        opts.onProgress?.(++done / total);
        // Yield periodically, not once per tile: nested timers clamp to ≥4 ms and would add
        // seconds of idle time to large exports.
        if (performance.now() - lastYield > 16) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          lastYield = performance.now();
        }
      }
    }
    if (opts.cancelled?.()) return null;
    return out;
  } finally {
    renderer?.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

/** True when these params describe the 3D family. */
export const is3D = (p: Params) => p.family === THREE_D;
