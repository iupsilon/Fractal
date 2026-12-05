import vertSrc from './shaders/fullscreen.vert.glsl?raw';
import fragSrc from './shaders/fractal.frag.glsl?raw';
import { REF_TEX_WIDTH, centerDelta, effectiveIter, isDeep, isDoubleFloat, referenceOrbit, type ReferenceOrbits } from './deep';
import { HYBRID_MAX, hybridSequence, type Params } from './params';

export interface DrawOptions {
  /** Added to the palette offset (colour cycling). */
  colorShift: number;
  samples: number;
  /** Render class ids (escaped / inside, Newton basin) for dimension analysis. */
  classify?: boolean;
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
    if (!gl) throw new Error('WebGL2 non disponibile in questo browser.');
    this.gl = gl;
    this.program = link(gl, compile(gl, gl.VERTEX_SHADER, vertSrc), compile(gl, gl.FRAGMENT_SHADER, fragSrc));
    this.vao = gl.createVertexArray()!;
    this.emptyRef = gl.createTexture()!;
    // The sampler must always see a complete texture, deep or not.
    gl.bindTexture(gl.TEXTURE_2D, this.emptyRef);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, 1, 1, 0, gl.RG, gl.FLOAT, new Float32Array(2));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private readonly emptyRef: WebGLTexture;
  /**
   * Reference orbits by key, most recent last. View, export and analysis jobs can run at once
   * with different params: one entry each avoids recomputing an orbit every frame.
   */
  private readonly refs = new Map<string, { tex: WebGLTexture; orbits: Omit<ReferenceOrbits, 'data'> | null }>();

  /**
   * Binds the reference orbits for `p` on unit 0; null when not deep, or when an orbit escapes
   * at once (Julia centre outside the set, c beyond the bailout): nothing to perturb around.
   */
  private bindReference(p: Params): Omit<ReferenceOrbits, 'data'> | null {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0);
    if (!isDeep(p)) {
      gl.bindTexture(gl.TEXTURE_2D, this.emptyRef);
      return null;
    }
    const key = [p.type, p.power, p.hybrid, p.centerX, p.centerXLo, p.centerY, p.centerYLo, p.julia, p.juliaCx, p.juliaCy, effectiveIter(p), p.bailout].join();
    let ref = this.refs.get(key);
    if (ref) {
      this.refs.delete(key);
    } else {
      const orbits = referenceOrbit(p);
      const rows = Math.ceil(orbits.data.length / 2 / REF_TEX_WIDTH);
      const data = new Float32Array(REF_TEX_WIDTH * rows * 2);
      data.set(orbits.data);
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, REF_TEX_WIDTH, rows, 0, gl.RG, gl.FLOAT, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const usable = orbits.len >= 2 && orbits.crit.every((o) => o.len >= 2);
      ref = { tex, orbits: usable ? { len: orbits.len, crit: orbits.crit } : null };
      if (this.refs.size >= 3) {
        const [oldKey, old] = this.refs.entries().next().value!;
        gl.deleteTexture(old.tex);
        this.refs.delete(oldKey);
      }
    }
    this.refs.set(key, ref);
    gl.bindTexture(gl.TEXTURE_2D, ref.tex);
    return ref.orbits;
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
    const t: RenderTarget = { tex, fbo, width: 0, height: 0 };
    this.resizeTarget(t, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`Framebuffer incompleto (0x${status.toString(16)}).`);
    return t;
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
    gl.uniform1f(this.u('u_rotation'), (p.rotation * Math.PI) / 180);
    gl.uniform1i(this.u('u_samples'), o.samples);
    gl.uniform1i(this.u('u_classify'), o.classify ? 1 : 0);

    gl.uniform1i(this.u('u_type'), p.type);
    gl.uniform1i(this.u('u_julia'), p.julia ? 1 : 0);
    gl.uniform2f(this.u('u_juliaC'), p.juliaCx, p.juliaCy);
    gl.uniform2f(this.u('u_juliaCLo'), p.juliaCx - Math.fround(p.juliaCx), p.juliaCy - Math.fround(p.juliaCy));
    gl.uniform1f(this.u('u_power'), p.power);
    gl.uniform1i(this.u('u_maxIter'), effectiveIter(p));
    const ref = this.bindReference(p);
    gl.uniform1i(this.u('u_deep'), ref ? 1 : 0);
    // Double-float for the types perturbation cannot do, and as a fallback when it has no
    // usable reference orbit (an orbit escaping at once).
    gl.uniform1i(this.u('u_df'), isDoubleFloat(p) || (isDeep(p) && !ref) ? 1 : 0);
    gl.uniform1i(this.u('u_ref'), 0);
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
    throw new Error(`Errore di compilazione shader:\n${gl.getShaderInfoLog(s)}`);
  }
  return s;
}

function link(gl: WebGL2RenderingContext, vs: WebGLShader, fs: WebGLShader): WebGLProgram {
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error(`Errore di link del programma:\n${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}
