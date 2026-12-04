#version 300 es
precision highp float;
precision highp int;

out vec4 outColor;

// View
uniform vec2 u_resolution;   // full image size in pixels (not the tile)
uniform vec2 u_offset;       // tile origin inside the full image (export renders tile by tile)
uniform vec2 u_center;       // complex-plane point at the screen centre
uniform float u_scale;       // half of the visible height, in complex units
uniform float u_rotation;    // radians
uniform int u_samples;       // supersampling grid side (1 = no AA)
uniform bool u_classify;     // output class ids instead of colours (fractal dimension analysis)

// Fractal (u_type values must match FRACTAL_TYPES in params.ts)
uniform int u_type;          // 0 Mandelbrot, 1 Burning Ship, 2 Tricorn, 3 Newton, 4 Celtic,
                             // 5 Buffalo, 6 Perpendicular, 7 Phoenix, 8 Lambda
uniform bool u_julia;        // escape-time: Julia set of u_juliaC; Newton: Nova (+c)
uniform vec2 u_juliaC;
uniform float u_power;
uniform int u_maxIter;
uniform float u_bailout;
uniform float u_relax;       // Newton step multiplier
uniform vec2 u_phoenixP;     // Phoenix: z' = z² + c + p·z₋₁

// Deep zoom (perturbation): reference orbit Z_n at the view centre, one texel per n, followed
// (Julia only) by the orbit of the critical point 0 used for rebasing. Mandelbrot's centre
// orbit already starts at 0, so there u_critStart = 0 and u_critLen = u_refLen.
uniform bool u_deep;
uniform highp sampler2D u_ref;
uniform int u_refLen;
uniform int u_critStart;
uniform int u_critLen;

// Colouring (u_colorMode values must match COLOR_MODES in params.ts)
uniform int u_colorMode;     // 0 smooth, 1 point trap, 2 cross trap, 3 stripe average
uniform vec2 u_trapPoint;
uniform float u_stripeDensity;
uniform vec3 u_palA;
uniform vec3 u_palB;
uniform vec3 u_palC;
uniform vec3 u_palD;
uniform float u_colorFreq;
uniform float u_colorOffset;
uniform vec3 u_interior;

const int MAX_ITER_CAP = 100000;  // matches effectiveIter() cap in deep.ts
const int REF_TEX_WIDTH = 2048;   // matches deep.ts
const float TAU = 6.28318530718;
const float NEWTON_TOL = 1e-5;

// Cosine palette (Inigo Quilez): a + b * cos(2pi * (c * t + d))
vec3 palette(float t) {
  return u_palA + u_palB * cos(TAU * (u_palC * t + u_palD));
}

vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 cdiv(vec2 a, vec2 b) { return vec2(a.x * b.x + a.y * b.y, a.y * b.x - a.x * b.y) / dot(b, b); }
vec2 cpow(vec2 z, float p) {
  float r = length(z);
  if (r == 0.0) return vec2(0.0);
  float a = atan(z.y, z.x) * p;
  return pow(r, p) * vec2(cos(a), sin(a));
}

// Degree that drives escape growth (smooth colouring). Perpendicular, Phoenix, Lambda: fixed 2.
float degree() {
  return (u_type == 6 || u_type == 7 || u_type == 8) ? 2.0 : u_power;
}

// One step of the escape-time map (Phoenix is handled by the caller: it needs z₋₁).
vec2 escapeStep(vec2 z, vec2 c) {
  if (u_type == 6) return vec2(z.x * z.x - z.y * z.y, -2.0 * abs(z.x) * z.y) + c;  // Perpendicular
  if (u_type == 8) return cmul(c, cmul(z, vec2(1.0, 0.0) - z));                   // Lambda: λ z (1 − z)
  if (u_type == 1) z = abs(z);           // Burning Ship
  else if (u_type == 2) z.y = -z.y;      // Tricorn (conjugate)
  z = (u_power == 2.0) ? vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) : cpow(z, u_power);
  if (u_type == 4) z.x = abs(z.x);       // Celtic: |Re(zᵖ)|
  else if (u_type == 5) z = abs(z);      // Buffalo: |Re(zᵖ)| + i|Im(zᵖ)|
  return z + c;
}

vec2 refZ(int m) {
  return texelFetch(u_ref, ivec2(m % REF_TEX_WIDTH, m / REF_TEX_WIDTH), 0).xy;
}

// p = absolute point (float32, fine for shallow views); d = offset from the view centre,
// which stays accurate at any zoom and is what perturbation iterates on.
vec3 shadeEscape(vec2 p, vec2 d) {
  vec2 jc = u_juliaC;
  // Burning Ship and Buffalo are conventionally drawn with the imaginary axis flipped (upright).
  if (u_type == 1 || u_type == 5) { p.y = -p.y; jc.y = -jc.y; }
  // Lambda's critical point is 1/2, everyone else's is 0.
  vec2 z = u_julia ? p : (u_type == 8 ? vec2(0.5, 0.0) : vec2(0.0));
  vec2 zPrev = vec2(0.0);  // Phoenix
  vec2 c = u_julia ? jc : p;
  // Some maps keep bounded orbits beyond a small bailout: raise it so points are not misclassified.
  float bail = u_bailout;
  // Lambda: the filled Julia set reaches about 1 + 1/|λ| (repelling fixed point 1 − 1/λ).
  if (u_type == 8) bail = max(bail, 2.0 + 2.0 / max(length(c), 1e-3));
  // Phoenix: p·z₋₁ can pull an orbit back after |z| passed 2.
  if (u_type == 7) bail = max(bail, 2.0 + length(u_phoenixP));
  float bail2 = bail * bail;
  float trap = 1e20;
  float stripe = 0.0;
  float stripePrev = 0.0;
  int n = 0;
  bool escaped = false;

  // Perturbation: z = Z_m + dz, with dz' = (2 Z_m + dz) dz + dc. When z gets smaller than
  // dz (or the reference runs out) we rebase onto the critical orbit, which starts at 0:
  // dz = z, m = 0 (Zhuoran's method, no glitches).
  vec2 dz = u_julia ? d : vec2(0.0);
  vec2 dc = u_julia ? vec2(0.0) : d;
  int base = 0;          // start of the orbit in use inside the texture
  int len = u_refLen;    // its length
  int m = 0;
  vec2 Z = refZ(0);      // 0 for Mandelbrot, the view centre for Julia
  // An orbit that escapes at once cannot be perturbed (Julia: centre outside the set, or c
  // beyond the bailout). z and c above already hold the plain float32 start values for that.
  bool deep = u_deep && u_refLen >= 2 && u_critLen >= 2;

  for (int i = 0; i < MAX_ITER_CAP; i++) {
    if (i >= u_maxIter) break;
    if (deep) {
      dz = cmul(2.0 * Z + dz, dz) + dc;
      m++;
      Z = refZ(base + m);
      z = Z + dz;
      if (dot(z, z) < dot(dz, dz) || m >= len - 1) {
        dz = z;
        base = u_critStart;
        len = u_critLen;
        m = 0;
        Z = vec2(0.0);
      }
    } else if (u_type == 7) {
      vec2 zNext = cmul(z, z) + c + cmul(u_phoenixP, zPrev);
      zPrev = z;
      z = zNext;
    } else {
      z = escapeStep(z, c);
    }
    n = i + 1;
    if (u_colorMode == 1) {
      trap = min(trap, length(z - u_trapPoint));
    } else if (u_colorMode == 2) {
      trap = min(trap, min(abs(z.x - u_trapPoint.x), abs(z.y - u_trapPoint.y)));
    } else if (u_colorMode == 3) {
      stripePrev = stripe;
      stripe += 0.5 + 0.5 * sin(u_stripeDensity * atan(z.y, z.x));
    }
    if (dot(z, z) > bail2) { escaped = true; break; }
  }

  // Fractional part of the escape count: removes the banding of integer iterations.
  float frac = 0.0;
  if (escaped) {
    frac = 1.0 - log(log(length(z)) / log(bail)) / log(max(degree(), 1.01));
    frac = clamp(frac, 0.0, 1.0);
  }
  float nu = float(n) - 1.0 + frac;

  // Class 1 = escaped, 0 = inside: their boundary is the fractal measured by box counting.
  if (u_classify) return vec3(escaped ? 1.0 : 0.0, 0.0, 0.0);

  if (u_colorMode == 1 || u_colorMode == 2) {
    // Orbit traps colour the interior too: that is where most of their structure lives.
    vec3 col = palette(u_colorFreq * -log(trap + 1e-6) * 0.5 + u_colorOffset);
    return escaped ? col : col * 0.55;
  }
  if (!escaped) return u_interior;
  if (u_colorMode == 3) {
    float avg = stripe / float(n);
    float avgPrev = n > 1 ? stripePrev / float(n - 1) : avg;
    return palette(u_colorFreq * mix(avgPrev, avg, frac) * 2.0 + u_colorOffset);
  }
  return palette(u_colorFreq * log(nu + 1.0) + u_colorOffset);
}

// Newton's method on z^d - 1; with u_julia it becomes a Nova fractal (+c every step).
vec3 shadeNewton(vec2 p) {
  float d = max(floor(u_power + 0.5), 2.0);
  vec2 z = p;
  float stepLen = 1.0;
  int n = 0;
  bool converged = false;

  for (int i = 0; i < MAX_ITER_CAP; i++) {
    if (i >= u_maxIter) break;
    vec2 zd1 = cpow(z, d - 1.0);
    vec2 f = cmul(zd1, z) - vec2(1.0, 0.0);
    vec2 df = d * zd1;
    // Nova adds c every step, so convergence is measured on the actual move of z.
    vec2 dz = u_relax * cdiv(f, df) - (u_julia ? u_juliaC : vec2(0.0));
    z -= dz;
    n = i + 1;
    stepLen = length(dz);
    if (stepLen < NEWTON_TOL) { converged = true; break; }
  }
  if (!converged) return u_classify ? vec3(0.0) : u_interior;

  // Which root (sector of the unit circle) we landed on.
  float root = mod(floor(atan(z.y, z.x) / TAU * d + 0.5), d);
  // Class = basin of attraction (root index + 1); boundaries between basins are the fractal.
  if (u_classify) return vec3((root + 1.0) / 16.0, 0.0, 0.0);
  // Smooth iteration count assuming quadratic convergence.
  float nu = float(n) - log2(max(log(stepLen) / log(NEWTON_TOL), 1.0));
  vec3 col = palette(root / d + 0.03 * u_colorFreq * nu + u_colorOffset);
  return col * (0.25 + 0.75 * exp(-0.12 * u_colorFreq * nu));
}

void main() {
  float cs = cos(u_rotation);
  float sn = sin(u_rotation);
  vec3 col = vec3(0.0);

  for (int sy = 0; sy < 4; sy++) {
    if (sy >= u_samples) break;
    for (int sx = 0; sx < 4; sx++) {
      if (sx >= u_samples) break;
      vec2 jitter = (vec2(sx, sy) + 0.5) / float(u_samples) - 0.5;
      vec2 uv = (gl_FragCoord.xy + u_offset + jitter - 0.5 * u_resolution) / u_resolution.y * 2.0 * u_scale;
      vec2 d = vec2(cs * uv.x - sn * uv.y, sn * uv.x + cs * uv.y);
      vec2 p = u_center + d;
      col += (u_type == 3) ? shadeNewton(p) : shadeEscape(p, d);
    }
  }

  outColor = vec4(clamp(col / float(u_samples * u_samples), 0.0, 1.0), 1.0);
}
