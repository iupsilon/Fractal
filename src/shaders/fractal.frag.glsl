#version 300 es
precision highp float;
precision highp int;

out vec4 outColor;

// View
uniform vec2 u_resolution;   // drawing buffer size in pixels
uniform vec2 u_center;       // complex-plane point at the screen centre
uniform float u_scale;       // half of the visible height, in complex units
uniform float u_rotation;    // radians
uniform int u_samples;       // supersampling grid side (1 = no AA)

// Fractal (u_type values must match FRACTAL_TYPES in params.ts)
uniform int u_type;          // 0 Mandelbrot, 1 Burning Ship, 2 Tricorn, 3 Newton
uniform bool u_julia;        // escape-time: Julia set of u_juliaC; Newton: Nova (+c)
uniform vec2 u_juliaC;
uniform float u_power;
uniform int u_maxIter;
uniform float u_bailout;
uniform float u_relax;       // Newton step multiplier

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

const int MAX_ITER_CAP = 10000;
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

vec2 escapeStep(vec2 z, vec2 c) {
  if (u_type == 1) z = abs(z);           // Burning Ship
  else if (u_type == 2) z.y = -z.y;      // Tricorn (conjugate)
  z = (u_power == 2.0) ? vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) : cpow(z, u_power);
  return z + c;
}

vec3 shadeEscape(vec2 p) {
  vec2 jc = u_juliaC;
  // Burning Ship is conventionally drawn with the imaginary axis flipped (ship upright).
  if (u_type == 1) { p.y = -p.y; jc.y = -jc.y; }
  vec2 z = u_julia ? p : vec2(0.0);
  vec2 c = u_julia ? jc : p;
  float bail2 = u_bailout * u_bailout;
  float trap = 1e20;
  float stripe = 0.0;
  float stripePrev = 0.0;
  int n = 0;
  bool escaped = false;

  for (int i = 0; i < MAX_ITER_CAP; i++) {
    if (i >= u_maxIter) break;
    z = escapeStep(z, c);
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
    frac = 1.0 - log(log(length(z)) / log(u_bailout)) / log(max(u_power, 1.01));
    frac = clamp(frac, 0.0, 1.0);
  }
  float nu = float(n) - 1.0 + frac;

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
  if (!converged) return u_interior;

  // Which root (sector of the unit circle) we landed on.
  float root = mod(floor(atan(z.y, z.x) / TAU * d + 0.5), d);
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
      vec2 uv = (gl_FragCoord.xy + jitter - 0.5 * u_resolution) / u_resolution.y * 2.0 * u_scale;
      vec2 p = u_center + vec2(cs * uv.x - sn * uv.y, sn * uv.x + cs * uv.y);
      col += (u_type == 3) ? shadeNewton(p) : shadeEscape(p);
    }
  }

  outColor = vec4(clamp(col / float(u_samples * u_samples), 0.0, 1.0), 1.0);
}
