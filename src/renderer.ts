import vertSrc from './shaders/fullscreen.vert.glsl?raw';
import fragSrc from './shaders/fractal.frag.glsl?raw';
import type { Params } from './params';

export interface DrawOptions {
  /** Added to the palette offset (colour cycling). */
  colorShift: number;
  samples: number;
}

/** Export renders are split into tiles so a single draw call cannot hit the GPU watchdog. */
const TILE = 512;

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private readonly program: WebGLProgram;
  private readonly vao: WebGLVertexArrayObject;
  private readonly loc = new Map<string, WebGLUniformLocation | null>();

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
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
  }

  /** Largest drawing buffer side this GPU accepts. */
  get maxSize(): number {
    const gl = this.gl;
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    return Math.min(dims[0], dims[1], gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number);
  }

  draw(p: Params, o: DrawOptions, tiled = false): void {
    const gl = this.gl;
    const w = this.canvas.width;
    const h = this.canvas.height;
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    this.setUniforms(p, o, w, h);

    if (!tiled) {
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      return;
    }
    gl.enable(gl.SCISSOR_TEST);
    for (let y = 0; y < h; y += TILE) {
      for (let x = 0; x < w; x += TILE) {
        gl.scissor(x, y, TILE, TILE);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.flush();
      }
    }
    gl.disable(gl.SCISSOR_TEST);
  }

  private u(name: string): WebGLUniformLocation | null {
    if (!this.loc.has(name)) this.loc.set(name, this.gl.getUniformLocation(this.program, name));
    return this.loc.get(name)!;
  }

  private setUniforms(p: Params, o: DrawOptions, w: number, h: number): void {
    const gl = this.gl;
    gl.uniform2f(this.u('u_resolution'), w, h);
    gl.uniform2f(this.u('u_center'), p.centerX, p.centerY);
    gl.uniform1f(this.u('u_scale'), p.scale);
    gl.uniform1f(this.u('u_rotation'), (p.rotation * Math.PI) / 180);
    gl.uniform1i(this.u('u_samples'), o.samples);

    gl.uniform1i(this.u('u_type'), p.type);
    gl.uniform1i(this.u('u_julia'), p.julia ? 1 : 0);
    gl.uniform2f(this.u('u_juliaC'), p.juliaCx, p.juliaCy);
    gl.uniform1f(this.u('u_power'), p.power);
    gl.uniform1i(this.u('u_maxIter'), p.maxIter);
    gl.uniform1f(this.u('u_bailout'), p.bailout);
    gl.uniform1f(this.u('u_relax'), p.relax);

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
