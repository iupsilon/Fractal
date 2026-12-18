import vertSrc from './shaders/fullscreen.vert.glsl?raw';
import fragSrc from './shaders/fractal.frag.glsl?raw';
import { MAX_ITER, REF_TEX_WIDTH, centerDelta, effectiveIter, isDeep, isDoubleFloat, isExt, isFractionalPower, mirrorable, needsDDPower, refBits, refOffset, referenceOrbit, type ReferenceOrbits } from './deep';
import { buildBla } from './bla';
import { HISTOGRAM, buildCdf, histKey, probeSize, usesHistogram } from './histogram';
import { t } from './i18n';
import type { Tile } from './scheduler';
import { pow2, toDouble } from './fixed';

/** Reference orbits uploaded as a texture, with what they were computed for. */
interface CachedRef extends ReferenceOrbits {
  tex: WebGLTexture;
  /** BLA tables for these orbits, built for pixel offsets up to 2^dcLog (Julia: any). */
  bla?: { tex: WebGLTexture; dcLog: number; starts: Map<number, number> };
  /** Everything but the view the orbits depend on. */
  family: string;
  /** False when an orbit escapes at once: nothing to perturb around. */
  usable: boolean;
}

/** What the shader needs of the bound reference for one draw. */
interface BoundRef {
  len: number;
  crit: { start: number; len: number }[];
  /** View centre − reference point. */
  offset: [number, number];
  mirror: boolean;
  ext: boolean;
  /** Table start of each critical orbit (rebasing target), when BLA is on. */
  bla: number[] | null;
}

/** Texture of `texels` RGBA32F texels, REF_TEX_WIDTH wide. */
function floatTexture(gl: WebGL2RenderingContext, src: Float32Array): WebGLTexture {
  const texels = src.length / 4;
  const rows = Math.max(1, Math.ceil(texels / REF_TEX_WIDTH));
  const data = new Float32Array(REF_TEX_WIDTH * rows * 4);
  data.set(src);
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, REF_TEX_WIDTH, rows, 0, gl.RGBA, gl.FLOAT, data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  return tex;
}

/**
 * BLA skips iterations: only with a holomorphic-or-folded integer power (non-integer powers
 * have the branch cut) and smooth colouring (orbit traps and stripes need every z).
 */
const blaApplies = (p: Params) => !isFractionalPower(p) && (p.colorMode === COLOR_MODES['Smooth (iterazioni)'] || p.colorMode === HISTOGRAM);

/** Splits x into a float32 mantissa in [1, 2) and an integer exponent (x = m · 2^e). */
function floatExp(x: number): [number, number] {
  if (x === 0) return [0, -1e7];
  const e = Math.floor(Math.log2(Math.abs(x)));
  return [x * pow2(-e), e];
}
import { COLOR_MODES, FRACTAL_TYPES, HYBRID_MAX, hybridSequence, lyapSequence, type Params } from './params';

export interface DrawOptions {
  /** Added to the palette offset (colour cycling). */
  colorShift: number;
  samples: number;
  /** Render class ids (escaped / inside, Newton basin) for dimension analysis. */
  classify?: boolean;
  /**
   * Adaptive antialiasing: a one-sample render of the same image (never the target drawn
   * into). Pixels whose 3×3 neighbourhood there has one colour keep it; the others take all
   * samples. `origin` = image position of the guide's pixel (0, 0).
   */
  guide?: { target: RenderTarget; origin: [number, number] };
  /** Histogram colouring: CDF to use (histogram.ts histKey). Default: the one of the params. */
  histKey?: string;
  /** Probe render: escape counts instead of colours (histogram.ts). */
  nuOut?: boolean;
}

/** Offscreen colour buffer the fractal is rendered into, tile by tile. */
export interface RenderTarget {
  readonly fbo: WebGLFramebuffer;
  readonly tex: WebGLTexture;
  width: number;
  height: number;
}

export interface TileDraw {
  /** Size of the whole image the tile belongs to. */
  res: [number, number];
  /** Rectangle written in the target (GL coordinates, origin bottom-left). */
  dst: [number, number, number, number];
  /** Position of target pixel (0,0) inside the whole image. Default (0,0). */
  offset?: [number, number];
}

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly loc = new Map<string, WebGLUniformLocation | null>();

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error(t('WebGL2 non disponibile in questo browser.'));
    this.gl = gl;
    this.program = link(gl, compile(gl, gl.VERTEX_SHADER, vertSrc), compile(gl, gl.FRAGMENT_SHADER, fragSrc));
    this.vao = gl.createVertexArray()!;
    this.emptyRef = gl.createTexture()!;
    // The sampler must always see a complete texture, deep or not.
    gl.bindTexture(gl.TEXTURE_2D, this.emptyRef);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 1, 1, 0, gl.RGBA, gl.FLOAT, new Float32Array(4));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private readonly emptyRef: WebGLTexture;
  /**
   * Histogram CDF textures by histKey, most recent last (tex null: nothing escaped), with the
   * iterations of their probe: counts are placed on the axis by those, also for other views.
   */
  private readonly hists = new Map<string, { tex: WebGLTexture | null; iter: number }>();
  /** Probe images in progress, by histKey: jobs probing different views interleave tiles. */
  private readonly probes = new Map<string, RenderTarget>();

  hasHistogram(key: string): boolean {
    return this.hists.has(key);
  }

  /**
   * One probe tile (histogram.ts probeTiles) for an image of `res` with params `p`; the last one
   * reads the probe back and stores its CDF. Blocks for that last tile only: earlier ones went
   * through the pacer in earlier batches.
   */
  drawProbe(p: Params, t: Tile, res: [number, number]): void {
    const [pw, ph] = probeSize(res[0], res[1]);
    const key = histKey(p);
    // Another job of the same view finished this probe first: its CDF stands (a new target
    // would miss the tiles drawn before it).
    if (this.hists.has(key)) return;
    let target = this.probes.get(key);
    if (!target) {
      target = this.createTarget(pw, ph);
      this.probes.set(key, target);
    }
    // A job replaced before finishing leaves its probe behind: keep only a few.
    while (this.probes.size > 4) {
      const [k, v] = this.probes.entries().next().value!;
      this.deleteTarget(v);
      this.probes.delete(k);
    }
    this.drawTile(target, p, { colorShift: 0, samples: 1, nuOut: true }, { res: [pw, ph], dst: [t.x, t.y, t.w, t.h] });
    if (!t.probeLast) return;
    // The target's own size: a job of the same view at another aspect may have created it.
    const cdf = buildCdf(this.read(target, 0, 0, target.width, target.height));
    this.deleteTarget(target);
    this.probes.delete(key);
    const gl = this.gl;
    let tex: WebGLTexture | null = null;
    if (cdf) {
      const data = new Float32Array(cdf.length * 4);
      cdf.forEach((v, i) => {
        data[4 * i] = v;
      });
      // floatTexture binds to the active unit: keep it off unit 0 (reference orbit).
      gl.activeTexture(gl.TEXTURE3);
      tex = floatTexture(gl, data);
      gl.activeTexture(gl.TEXTURE0);
    }
    const old = this.hists.get(key);
    if (old?.tex) gl.deleteTexture(old.tex);
    this.hists.delete(key);
    this.hists.set(key, { tex, iter: effectiveIter(p) });
    // A few views (screen, export, video) at once; older ones are recomputed when needed.
    while (this.hists.size > 4) {
      const [k, v] = this.hists.entries().next().value!;
      if (v.tex) gl.deleteTexture(v.tex);
      this.hists.delete(k);
    }
  }
  /**
   * Reference orbits by key, most recent last. View, export and analysis jobs can run at once
   * with different params: one entry each avoids recomputing an orbit every frame.
   */
  private readonly refs: CachedRef[] = [];

  /**
   * Binds the reference orbits for `p` on unit 0; null when not deep, or when an orbit escapes
   * at once (Julia centre outside the set, c beyond the bailout): nothing to perturb around.
   *
   * Orbits are reused while their point stays within a few view heights of the centre (any
   * point works with rebasing; a near one keeps the offsets small) and they have enough
   * iterations and precision: pans and small zooms do not recompute them, which matters for
   * the fixed-point orbits of extreme zooms (up to about a second).
   */
  private bindReference(p: Params, res: [number, number]): BoundRef | null {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.emptyRef);
    gl.activeTexture(gl.TEXTURE0);
    if (!isDeep(p)) {
      gl.bindTexture(gl.TEXTURE_2D, this.emptyRef);
      return null;
    }
    const family = [p.type, p.power, p.hybrid, p.julia, p.juliaCx, p.juliaCy, p.bailout].join();
    const iter = effectiveIter(p);
    const ext = isExt(p);
    const bits = refBits(p);
    const ddPower = needsDDPower(p);
    // Non-integer power on the real axis: keep the reference there (pixels are mirrored onto it).
    const onAxis = mirrorable(p) && p.centerY === 0 && p.centerYLo === 0;
    const lambdaC = !p.julia && (p.type === FRACTAL_TYPES['Lambda (logistica)'] || (p.type === FRACTAL_TYPES['Ibrido alternato'] && hybridSequence(p.hybrid).includes(FRACTAL_TYPES['Lambda (logistica)'])));
    const fits = (r: CachedRef) => {
      if (r.family !== family || r.ext !== ext || r.bits < bits - 32) return false;
      if (ddPower && !r.ddPower) return false;
      // Too few iterations if any orbit (main or critical) was cut rather than escaped.
      if (r.iter < iter && [r.len, ...r.crit.map((o) => o.len)].some((n) => n === r.iter + 1)) return false;
      if (onAxis && r.y !== 0n) return false;
      const [dx, dy] = refOffset(p, r);
      // Lambda's step uses c, which the shader takes from the view centre: the reference must sit there.
      if (lambdaC && (dx !== 0 || dy !== 0)) return false;
      return Math.hypot(dx, dy) <= 3 * p.scale;
    };
    const i = this.refs.findIndex(fits);
    let ref: CachedRef;
    if (i >= 0) {
      ref = this.refs.splice(i, 1)[0];
    } else {
      // Some headroom, so zooming in a little does not recompute at once.
      const orbits = referenceOrbit(p, Math.min(MAX_ITER, Math.ceil(iter * 1.25)));
      const usable = orbits.len >= 2 && orbits.crit.every((o) => o.len >= 2);
      ref = { ...orbits, tex: floatTexture(gl, orbits.data), family, usable };
      if (this.refs.length >= 3) {
        const old = this.refs.shift()!;
        gl.deleteTexture(old.tex);
        if (old.bla) gl.deleteTexture(old.bla.tex);
      }
    }
    this.refs.push(ref);
    gl.bindTexture(gl.TEXTURE_2D, ref.tex);
    if (!ref.usable) return null;
    const offset = refOffset(p, ref);
    let bla: number[] | null = null;
    if (blaApplies(p)) {
      // Largest pixel offset from the reference point (Julia: dc = 0, any table works).
      const dcLog = p.julia ? -Infinity : Math.log2(Math.hypot(...offset) + p.scale * Math.hypot(res[0] / res[1], 1) * 1.01);
      if (!ref.bla || dcLog > ref.bla.dcLog) {
        if (ref.bla) gl.deleteTexture(ref.bla.tex);
        // Built with some room, so zooming out a little keeps the table.
        const built = p.julia ? -Infinity : dcLog + 1;
        const types = p.type === FRACTAL_TYPES['Ibrido alternato'] ? hybridSequence(p.hybrid) : [p.type];
        const orbits = [{ start: 0, len: ref.len, phase: 0 }, ...ref.crit.map((o, k) => ({ ...o, phase: k }))];
        const flip = p.type === FRACTAL_TYPES['Burning Ship'] || p.type === FRACTAL_TYPES.Buffalo ? -1 : 1;
        // The map's c for Lambda: the Julia constant, or the reference point.
        const C: [number, number] = p.julia ? [p.juliaCx, flip * p.juliaCy] : [toDouble(ref.x, ref.bits), flip * toDouble(ref.y, ref.bits)];
        const table = buildBla(ref.data, orbits, (phase, m) => types[(phase + m) % types.length], Math.round(p.power), C, built);
        ref.bla = { tex: floatTexture(gl, table.data), dcLog: built, starts: table.starts };
      }
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, ref.bla.tex);
      gl.activeTexture(gl.TEXTURE0);
      // Creating the table texture bound it to unit 0, in place of the reference orbit.
      gl.bindTexture(gl.TEXTURE_2D, ref.tex);
      const starts = ref.bla.starts;
      bla = ref.crit.map((o) => starts.get(o.start) ?? 0);
    }
    return { len: ref.len, crit: ref.crit, offset, mirror: mirrorable(p) && ref.y === 0n, ext, bla };
  }

  /** Largest render target side this GPU accepts. */
  get maxSize(): number {
    const gl = this.gl;
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    return Math.min(dims[0], dims[1], gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
  }

  createTarget(width: number, height: number): RenderTarget {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    const fbo = gl.createFramebuffer()!;
    const target: RenderTarget = { tex, fbo, width: 0, height: 0 };
    this.resizeTarget(target, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE)
      throw new Error(t('Framebuffer incompleto (0x{code}).', { code: status.toString(16) }));
    return target;
  }

  /** Reallocates (and clears to black) when the size changes. */
  resizeTarget(t: RenderTarget, width: number, height: number): void {
    if (t.width === width && t.height === height) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);
    t.width = width;
    t.height = height;
  }

  deleteTarget(t: RenderTarget): void {
    this.gl.deleteFramebuffer(t.fbo);
    this.gl.deleteTexture(t.tex);
  }

  /** Renders one rectangle of the fractal into the target. */
  drawTile(t: RenderTarget, p: Params, o: DrawOptions, d: TileDraw): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.viewport(0, 0, t.width, t.height);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(d.dst[0], d.dst[1], d.dst[2], d.dst[3]);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    this.setUniforms(p, o, d.res, d.offset ?? [0, 0]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Copies `src` into `dst` (same size). */
  copy(src: RenderTarget, dst: RenderTarget): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst.fbo);
    gl.blitFramebuffer(0, 0, src.width, src.height, 0, 0, dst.width, dst.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  /** Copies the target to the visible canvas (sizes are expected to match). */
  present(t: RenderTarget): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, t.fbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    // The browser may allocate a smaller drawing buffer than canvas.width/height.
    gl.blitFramebuffer(0, 0, t.width, t.height, 0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  }

  /**
   * Copies `src` into `dst` scaled and shifted so the image rendered with view `from` lines
   * up with view `to` (same rotation). Areas not covered by the old image are cleared.
   * Gives instant feedback while the new view is computed.
   */
  reproject(src: RenderTarget, dst: RenderTarget, from: Params, to: Params): void {
    const gl = this.gl;
    const W = src.width;
    const H = src.height;
    const k = from.scale / to.scale;
    const a = (to.rotation * Math.PI) / 180;
    const [dx, dy] = centerDelta(from, to);
    // Old centre offset expressed in the new view's (rotated) pixel axes.
    const ox = ((Math.cos(a) * dx + Math.sin(a) * dy) * H) / (2 * to.scale);
    const oy = ((-Math.sin(a) * dx + Math.cos(a) * dy) * H) / (2 * to.scale);
    const x0 = Math.round(W / 2 + ox - (k * W) / 2);
    const y0 = Math.round(H / 2 + oy - (k * H) / 2);
    const x1 = Math.round(W / 2 + ox + (k * W) / 2);
    const y1 = Math.round(H / 2 + oy + (k * H) / 2);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst.fbo);
    gl.viewport(0, 0, dst.width, dst.height);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src.fbo);
    gl.blitFramebuffer(0, 0, W, H, x0, y0, x1, y1, gl.COLOR_BUFFER_BIT, gl.LINEAR);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
  }

  /** Reads RGBA pixels, rows bottom-up (GL order). Blocks until the GPU is done. */
  read(t: RenderTarget, x: number, y: number, w: number, h: number): Uint8Array {
    const gl = this.gl;
    const px = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo);
    gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return px;
  }

  private u(name: string): WebGLUniformLocation | null {
    if (!this.loc.has(name)) this.loc.set(name, this.gl.getUniformLocation(this.program, name));
    return this.loc.get(name)!;
  }

  private setUniforms(p: Params, o: DrawOptions, res: [number, number], offset: [number, number]): void {
    const gl = this.gl;
    gl.uniform2f(this.u('u_resolution'), res[0], res[1]);
    gl.uniform2f(this.u('u_offset'), offset[0], offset[1]);
    // Centre as float32 hi + lo (double-float path); the plain path only reads hi.
    const cx = Math.fround(p.centerX + p.centerXLo);
    const cy = Math.fround(p.centerY + p.centerYLo);
    gl.uniform2f(this.u('u_center'), cx, cy);
    gl.uniform2f(this.u('u_centerLo'), p.centerX - cx + p.centerXLo, p.centerY - cy + p.centerYLo);
    gl.uniform1ui(this.u('u_zero'), 0);
    gl.uniform1f(this.u('u_scale'), p.scale);
    // The scale as mantissa and exponent: float32 cannot hold it below 1e-38.
    const [scaleM, scaleE] = floatExp(p.scale);
    gl.uniform1f(this.u('u_scaleM'), scaleM);
    gl.uniform1f(this.u('u_scaleE'), scaleE);
    gl.uniform1f(this.u('u_rotation'), (p.rotation * Math.PI) / 180);
    gl.uniform1i(this.u('u_samples'), o.samples);
    // Unit 2 is always rebound: a guide left bound could be the next draw's own target.
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, o.guide ? o.guide.target.tex : this.emptyRef);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.u('u_guide'), 2);
    gl.uniform1i(this.u('u_guideOn'), o.guide && o.samples > 1 && !o.classify ? 1 : 0);
    gl.uniform2i(this.u('u_guideOrigin'), o.guide?.origin[0] ?? 0, o.guide?.origin[1] ?? 0);
    // Unit 3: histogram CDF (or the empty texture).
    const hk = !o.nuOut && usesHistogram(p) ? o.histKey ?? histKey(p) : '';
    const hist = hk ? this.hists.get(hk) : undefined;
    if (hist) {
      // Most recently used last: the cache evicts from the front.
      this.hists.delete(hk);
      this.hists.set(hk, hist);
    }
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, hist?.tex ?? this.emptyRef);
    gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(this.u('u_hist'), 3);
    gl.uniform1i(this.u('u_histOn'), hist?.tex ? 1 : 0);
    gl.uniform1i(this.u('u_histIter'), hist?.iter ?? effectiveIter(p));
    gl.uniform1i(this.u('u_nuOut'), o.nuOut ? 1 : 0);
    gl.uniform1i(this.u('u_classify'), o.classify ? 1 : 0);

    gl.uniform1i(this.u('u_type'), p.type);
    gl.uniform1i(this.u('u_julia'), p.julia ? 1 : 0);
    gl.uniform2f(this.u('u_juliaC'), p.juliaCx, p.juliaCy);
    gl.uniform2f(this.u('u_juliaCLo'), p.juliaCx - Math.fround(p.juliaCx), p.juliaCy - Math.fround(p.juliaCy));
    gl.uniform1f(this.u('u_power'), p.power);
    gl.uniform1i(this.u('u_maxIter'), effectiveIter(p));
    const ref = this.bindReference(p, res);
    gl.uniform1i(this.u('u_deep'), ref ? 1 : 0);
    gl.uniform1i(this.u('u_ext'), ref?.ext ? 1 : 0);
    gl.uniform1i(this.u('u_mirror'), ref?.mirror ? 1 : 0);
    // Offset of the view centre from the reference point, as floatexp (vec2 mantissa, exponent).
    const [ox, oy] = ref?.offset ?? [0, 0];
    const big = Math.max(Math.abs(ox), Math.abs(oy));
    const [, oe] = floatExp(big);
    gl.uniform3f(this.u('u_refOffset'), big ? ox * pow2(-oe) : 0, big ? oy * pow2(-oe) : 0, oe);
    // Double-float for the types perturbation cannot do, and as a fallback when it has no
    // usable reference orbit (an orbit escaping at once).
    gl.uniform1i(this.u('u_df'), isDoubleFloat(p) || (isDeep(p) && !ref) ? 1 : 0);
    gl.uniform1i(this.u('u_ref'), 0);
    gl.uniform1i(this.u('u_bla'), 1);
    gl.uniform1i(this.u('u_blaOn'), ref?.bla ? 1 : 0);
    const blaStarts = new Int32Array(HYBRID_MAX);
    ref?.bla?.forEach((s, k) => {
      blaStarts[k] = s;
    });
    gl.uniform1iv(this.u('u_critBla'), blaStarts);
    gl.uniform1i(this.u('u_refLen'), ref?.len ?? 0);
    const starts = new Int32Array(HYBRID_MAX);
    const lens = new Int32Array(HYBRID_MAX);
    ref?.crit.forEach((o, k) => {
      starts[k] = o.start;
      lens[k] = o.len;
    });
    gl.uniform1iv(this.u('u_critStart'), starts);
    gl.uniform1iv(this.u('u_critLen'), lens);
    gl.uniform1f(this.u('u_bailout'), p.bailout);
    gl.uniform1f(this.u('u_relax'), p.relax);
    gl.uniform2f(this.u('u_phoenixP'), p.phoenixPx, p.phoenixPy);
    gl.uniform2f(this.u('u_phoenixPLo'), p.phoenixPx - Math.fround(p.phoenixPx), p.phoenixPy - Math.fround(p.phoenixPy));
    const seq = hybridSequence(p.hybrid);
    const padded = new Int32Array(HYBRID_MAX);
    padded.set(seq);
    gl.uniform1iv(this.u('u_hybrid'), padded);
    gl.uniform1i(this.u('u_hybridLen'), seq.length);
    gl.uniform1f(this.u('u_twist'), p.twist);
    const lyap = lyapSequence(p.lyapSeq);
    gl.uniform1ui(this.u('u_lyapSeq'), [...lyap].reduce((bits, ch, k) => (ch === 'B' ? bits | (1 << k) : bits), 0));
    gl.uniform1i(this.u('u_lyapLen'), lyap.length);

    gl.uniform1i(this.u('u_colorMode'), p.colorMode);
    gl.uniform2f(this.u('u_trapPoint'), p.trapX, p.trapY);
    gl.uniform1f(this.u('u_stripeDensity'), p.stripeDensity);
    gl.uniform3fv(this.u('u_palA'), p.palA);
    gl.uniform3fv(this.u('u_palB'), p.palB);
    gl.uniform3fv(this.u('u_palC'), p.palC);
    gl.uniform3fv(this.u('u_palD'), p.palD);
    gl.uniform1f(this.u('u_colorFreq'), p.colorFreq);
    gl.uniform1f(this.u('u_colorOffset'), p.colorOffset + o.colorShift);
    gl.uniform3fv(this.u('u_interior'), p.interior);
    const az = (p.lightAngle * Math.PI) / 180;
    const el = (p.lightElevation * Math.PI) / 180;
    gl.uniform1f(this.u('u_light'), p.light);
    gl.uniform3f(this.u('u_lightDir'), Math.cos(az) * Math.cos(el), Math.sin(az) * Math.cos(el), Math.sin(el));
    gl.uniform1f(this.u('u_relief'), p.relief);
    gl.uniform1f(this.u('u_gloss'), p.gloss);
    gl.uniform1f(this.u('u_edges'), p.edges);
    gl.uniform1i(this.u('u_kaleido'), p.kaleido);
  }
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
