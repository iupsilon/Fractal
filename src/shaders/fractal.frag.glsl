#version 300 es
precision highp float;
precision highp int;

out vec4 outColor;

// View
uniform vec2 u_resolution;   // full image size in pixels (not the tile)
uniform vec2 u_offset;       // tile origin inside the full image (export renders tile by tile)
uniform vec2 u_center;       // complex-plane point at the screen centre
uniform float u_scale;       // half of the visible height, in complex units
uniform float u_scaleM;      // the same as mantissa · 2^u_scaleE (float32 underflows below 1e-38)
uniform float u_scaleE;
uniform float u_rotation;    // radians
uniform int u_samples;       // supersampling grid side (1 = no AA)
uniform bool u_classify;     // output class ids instead of colours (fractal dimension analysis)
// Adaptive antialiasing: one-sample image of the same view (renderer.ts DrawOptions.guide).
uniform sampler2D u_guide;
uniform bool u_guideOn;
uniform ivec2 u_guideOrigin;  // image position of the guide's pixel (0, 0)

// Fractal (u_type values must match FRACTAL_TYPES in params.ts)
uniform int u_type;          // 0 Mandelbrot, 1 Burning Ship, 2 Tricorn, 3 Newton, 4 Celtic,
                             // 5 Buffalo, 6 Perpendicular, 7 Phoenix, 8 Lambda, 9 Magnet I,
                             // 10 Magnet II, 11 Halley, 12 Hybrid, 13 Vortex, 14 c·sin z,
                             // 15 c·cos z, 16 c·e^z, 17 Lyapunov, 18 rational z^p + c/z, 19 Householder
uniform bool u_julia;        // escape-time: Julia set of u_juliaC; Newton: Nova (+c)
uniform vec2 u_juliaC;
uniform float u_power;
uniform int u_maxIter;
uniform float u_bailout;
uniform float u_relax;       // Newton step multiplier
uniform vec2 u_phoenixP;     // Phoenix: z' = z² + c + p·z₋₁
uniform int u_hybrid[8];     // Hybrid: escape-time type used at step i is u_hybrid[i % u_hybridLen]
uniform int u_hybridLen;
uniform float u_twist;       // Vortex: z turns by u_twist·|z| radians before each step
uniform uint u_lyapSeq;      // Lyapunov: bit k set = letter k of the sequence is B (else A)
uniform int u_lyapLen;

// Deep zoom (perturbation): reference orbit Z_n at the view centre, one texel per n, followed
// by the orbits of the critical point used for rebasing, one per phase of the Hybrid sequence
// (u_critStart[k] starts with the map of step k; other types use k = 0 only). For the
// Mandelbrot-like sets the centre orbit already starts at the critical point, so there
// u_critStart[0] = 0 and u_critLen[0] = u_refLen.
uniform bool u_deep;
// Non-integer power with the reference orbit on the real axis (deep.ts mirrorable): pixels below
// the axis would jump across the branch cut, away from the reference, and lose their precision.
// The map commutes with conjugation there, so they are computed at their mirror image instead.
uniform bool u_mirror;
// Extreme zoom (deep.ts isExt): reference in fixed point, deltas iterated as floatexp.
uniform bool u_ext;
// View centre − reference point, as floatexp (mantissa x, y, exponent).
uniform vec3 u_refOffset;
// Bilinear approximation tables (bla.ts): 3 texels per entry, u_critBla[k] = table of crit orbit k.
uniform highp sampler2D u_bla;
uniform bool u_blaOn;
uniform int u_critBla[8];
uniform highp sampler2D u_ref;
uniform int u_refLen;
uniform int u_critStart[8];
uniform int u_critLen[8];

// Deep zoom (double-float): types perturbation cannot handle iterate with two float32 per
// number. The centre is u_center + u_centerLo; u_zero is 0, unknown to the compiler (see bar).
uniform bool u_df;
uniform vec2 u_centerLo;
uniform vec2 u_juliaCLo;     // low parts of u_juliaC and u_phoenixP (their float64 rounding error)
uniform vec2 u_phoenixPLo;
uniform uint u_zero;

// Colouring (u_colorMode values must match COLOR_MODES in params.ts)
uniform int u_colorMode;     // 0 smooth, 1 point trap, 2 cross trap, 3 stripe average, 4 histogram
// Histogram colouring (histogram.ts): CDF of the escape counts of a small probe render of the
// same view, HIST_BINS texels over x = log(ν + 1) / log(maxIter + 1). Without one (u_histOn
// off) mode 4 colours like smooth.
uniform highp sampler2D u_hist;
uniform bool u_histOn;
uniform int u_histIter;      // maxIter of the probe (a video keyframe has its own u_maxIter)
// Probe render: output x (16 bits in r, g) and b = 1 for escaped points instead of a colour.
uniform bool u_nuOut;
uniform vec2 u_trapPoint;
uniform float u_stripeDensity;
uniform vec3 u_palA;
uniform vec3 u_palB;
uniform vec3 u_palC;
uniform vec3 u_palD;
uniform float u_colorFreq;
uniform float u_colorOffset;
uniform vec3 u_interior;

// 3D look (escape-time only). The orbit derivative dz/dc gives the direction of the potential's
// gradient, used as a surface normal (embossed, metallic look) and for the distance estimate.
uniform float u_light;       // 0 = flat, 1 = full lighting
uniform vec3 u_lightDir;     // unit vector towards the light (z = up, out of the screen)
uniform float u_relief;      // how steep the surface looks
uniform float u_gloss;       // specular highlight strength
uniform float u_edges;       // darkening of thin filaments from the distance estimate
uniform int u_kaleido;       // mirror symmetry around the view centre (1 = off)

const int MAX_ITER_CAP = 100000;  // matches effectiveIter() cap in deep.ts
const int HIST_BINS = 1024;       // matches histogram.ts
const int REF_TEX_WIDTH = 2048;   // matches deep.ts
const float TAU = 6.28318530718;
const float NEWTON_TOL = 1e-5;
const float MAGNET_TOL2 = 1e-10;  // squared distance from 1
// c·sin z, c·cos z, c·e^z escape when |Im z| (Re z for e^z) passes this: beyond it the next
// step is about e^50 in size and never comes back. Small enough that e^z stays in float range.
const float TRANS_BAIL = 50.0;

// Cosine palette (Inigo Quilez): a + b * cos(2pi * (c * t + d))
vec3 palette(float t) {
  return u_palA + u_palB * cos(TAU * (u_palC * t + u_palD));
}

vec2 cmul(vec2 a, vec2 b) { return vec2(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
vec2 cdiv(vec2 a, vec2 b) { return vec2(a.x * b.x + a.y * b.y, a.y * b.x - a.x * b.y) / dot(b, b); }
// Principal argument in (−π, π]. A zero imaginary part counts as +0: atan(−0, x < 0) is −π
// on some GPUs and +π on others, and the float64 reference (deep.ts cpowFrac) uses +π.
float argP(vec2 z) {
  return z.y == 0.0 && z.x < 0.0 ? 0.5 * TAU : atan(z.y, z.x);
}
vec2 csin(vec2 z) { return vec2(sin(z.x) * cosh(z.y), cos(z.x) * sinh(z.y)); }
vec2 ccos(vec2 z) { return vec2(cos(z.x) * cosh(z.y), -sin(z.x) * sinh(z.y)); }
vec2 cexp(vec2 z) { return exp(z.x) * vec2(cos(z.y), sin(z.y)); }
bool transcendental() { return u_type >= 14 && u_type <= 16; }
vec2 cpow(vec2 z, float p) {
  float r = length(z);
  if (r == 0.0) return vec2(0.0);
  float a = argP(z) * p;
  return pow(r, p) * vec2(cos(a), sin(a));
}

// Degree that drives escape growth (smooth colouring). Perpendicular, Phoenix, Lambda, Magnet: 2.
// Rational z^p + c/z grows like z^p at infinity (the pole c/z is negligible there).
float degree() {
  if (u_type >= 6 && u_type <= 10) return 2.0;
  return u_power;
}

// Map type actually used at step i (Hybrid alternates between several).
int stepType(int i) {
  return u_type == 12 ? u_hybrid[i % u_hybridLen] : u_type;
}

// One step of the escape-time map of type t (Phoenix is handled by the caller: it needs z₋₁).
vec2 escapeStep(vec2 z, vec2 c, int t) {
  if (t == 14) return cmul(c, csin(z));
  if (t == 15) return cmul(c, ccos(z));
  if (t == 16) return cmul(c, cexp(z));
  if (t == 13) {                         // Vortex: twist proportional to |z|, then z^p + c
    float a = u_twist * length(z);
    z = cmul(z, vec2(cos(a), sin(a)));
    return ((u_power == 2.0) ? cmul(z, z) : cpow(z, u_power)) + c;
  }
  if (t == 6) return vec2(z.x * z.x - z.y * z.y, -2.0 * abs(z.x) * z.y) + c;  // Perpendicular
  if (t == 8) return cmul(c, cmul(z, vec2(1.0, 0.0) - z));                   // Lambda: λ z (1 − z)
  if (t == 9) {                                                              // Magnet I
    vec2 q = cdiv(cmul(z, z) + c - vec2(1.0, 0.0), 2.0 * z + c - vec2(2.0, 0.0));
    return cmul(q, q);
  }
  if (t == 18) {                                                             // Rational: z^p + c/z
    if (dot(z, z) < 1e-12) return c;                                         // pole hit: restart from c
    vec2 q = (u_power == 2.0) ? cmul(z, z) : cpow(z, u_power);
    return q + cdiv(c, z);
  }
  if (t == 10) {                                                             // Magnet II
    vec2 c1 = c - vec2(1.0, 0.0);
    vec2 c2 = c - vec2(2.0, 0.0);
    vec2 c12 = cmul(c1, c2);
    vec2 z2 = cmul(z, z);
    vec2 num = cmul(z2, z) + 3.0 * cmul(c1, z) + c12;
    vec2 den = 3.0 * z2 + 3.0 * cmul(c2, z) + c12 + vec2(1.0, 0.0);
    vec2 q = cdiv(num, den);
    return cmul(q, q);
  }
  if (t == 1) z = abs(z);           // Burning Ship
  else if (t == 2) z.y = -z.y;      // Tricorn (conjugate)
  z = (u_power == 2.0) ? vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) : cpow(z, u_power);
  if (t == 4) z.x = abs(z.x);       // Celtic: |Re(zᵖ)|
  else if (t == 5) z = abs(z);      // Buffalo: |Re(zᵖ)| + i|Im(zᵖ)|
  return z + c;
}

// Screen → complex-plane linear map of the current sample (rotation, kaleidoscope reflection,
// Burning Ship/Buffalo flip). Lighting maps the complex-plane gradient back with its transpose,
// so the light direction is in screen space whatever the view.
mat2 g_jac = mat2(1.0);
// Pixel offset from the view centre in units of the scale (d = g_dn · scale), for floatexp.
vec2 g_dn = vec2(0.0);

// Derivative of one step w.r.t. the parameter, using z before the step: der' = f'(z) der + s,
// with s = ∂f/∂c (scaled, 0 for Julia sets). Exact for holomorphic maps; for the abs() variants
// the holomorphic formula is a good-looking approximation.
vec2 derStep(vec2 z, vec2 c, vec2 der, vec2 derPrev, vec2 s, int t) {
  if (t == 7) return 2.0 * cmul(z, der) + cmul(u_phoenixP, derPrev) + s;  // Phoenix: + p·z₋₁
  if (t == 8) return cmul(cmul(c, vec2(1.0, 0.0) - 2.0 * z), der) + cmul(s, cmul(z, vec2(1.0, 0.0) - z));
  // c·f(z): f'(z) c der + f(z) ∂c.
  if (t == 14) return cmul(cmul(c, ccos(z)), der) + cmul(s, csin(z));
  if (t == 15) return -cmul(cmul(c, csin(z)), der) + cmul(s, ccos(z));
  if (t == 16) {
    vec2 e = cexp(z);
    return cmul(cmul(c, e), der) + cmul(s, e);
  }
  if (t == 18) {
    if (dot(z, z) < 1e-12) return s;
    vec2 invz = cdiv(vec2(1.0, 0.0), z);
    vec2 fz = (u_power == 2.0) ? 2.0 * z : u_power * cpow(z, u_power - 1.0);
    return cmul(fz - cmul(c, cmul(invz, invz)), der) + cmul(s, invz);
  }
  if (t == 13) {
    // Vortex: w = z·e^{iτ|z|}, so dw = e^{iτ|z|} (dz + iτ z d|z|) with d|z| = (z·dz)/|z|; then
    // the step is w^p + c. Not holomorphic: this is the derivative along der's direction.
    float r = length(z);
    float a = u_twist * r;
    vec2 e = vec2(cos(a), sin(a));
    vec2 w = cmul(z, e);
    vec2 dz = der + (r > 0.0 ? u_twist * dot(z, der) / r * vec2(-z.y, z.x) : vec2(0.0));
    vec2 pw = (u_power == 2.0) ? 2.0 * w : u_power * cpow(w, u_power - 1.0);
    return cmul(pw, cmul(e, dz)) + s;
  }
  if (u_power == 2.0 || (t >= 6 && t <= 10)) return 2.0 * cmul(z, der) + s;
  return u_power * cmul(cpow(z, u_power - 1.0), der) + s;
}

// --- perturbation -----------------------------------------------------------------------

// |c + d| − |c| without cancellation (c = reference value, d = small offset).
float diffabs(float c, float d) {
  float cd = c + d;
  if (c >= 0.0) return cd >= 0.0 ? d : -(2.0 * c + d);
  return cd > 0.0 ? 2.0 * c + d : -d;
}

// --- floatexp: complex value m · 2^e as vec3(m.x, m.y, e), max(|m.x|, |m.y|) in [1, 2) -------
// Float32 alone stops at 1e-38: extreme zooms keep pixel offsets this way. Zero has e = FE_ZERO_E.
const float FE_ZERO_E = -1e7;

// 2^k for an integer k: exact, built from the exponent bits; 0 below the float range.
float p2(float k) {
  if (k < -126.0) return 0.0;
  return intBitsToFloat(int(min(k, 127.0) + 127.0) << 23);
}
vec3 feNorm(vec2 m, float e) {
  float a = max(abs(m.x), abs(m.y));
  if (!(a > 1e-37)) return vec3(0.0, 0.0, FE_ZERO_E);
  float k = float(((floatBitsToInt(a) >> 23) & 255) - 127);
  return vec3(m * p2(-k), e + k);
}
vec3 feOf(vec2 v) { return feNorm(v, 0.0); }
vec2 feV(vec3 a) { return a.xy * p2(a.z); }  // to float32: 0 below its range
vec3 feNeg(vec3 a) { return vec3(-a.xy, a.z); }
vec3 feAdd(vec3 a, vec3 b) {
  if (a.z < b.z) { vec3 t = a; a = b; b = t; }
  return feNorm(a.xy + b.xy * p2(b.z - a.z), a.z);
}
vec3 feMul(vec3 a, vec3 b) { return feNorm(cmul(a.xy, b.xy), a.z + b.z); }
vec3 feMulC(vec3 a, vec2 b) { return feNorm(cmul(a.xy, b), a.z); }
vec3 feMulS(vec3 a, float s) { return feNorm(a.xy * s, a.z); }
// |a| < |b|
bool feLess(vec3 a, vec3 b) {
  float d = a.z - b.z;
  if (d < -2.0) return true;
  if (d > 2.0) return false;
  return dot(a.xy, a.xy) * p2(2.0 * d) < dot(b.xy, b.xy);
}
// diffabs(X, x) for X = Xm · 2^Xe and x = xm · 2^xe, in units of 2^xe (|result| ≤ 3|xm|).
float feDiffabs(float Xm, float Xe, float xm, float xe) {
  float k = Xe - xe;
  if (k > 126.0) return Xm >= 0.0 ? xm : -xm;  // |X| ≫ |x|: no sign change
  return diffabs(Xm * p2(k), xm);              // X below 2^-126 · |x| counts as 0: |x|
}

// (W + w)^n − W^n for an integer n ≥ 2, with no cancellation:
// w · Σ_{k=1..n} C(n,k) W^(n−k) w^(k−1), by Horner in w.
vec2 powDelta(vec2 W, vec2 w, int n) {
  vec2 acc = vec2(1.0, 0.0);
  vec2 wk = W;
  float binom = float(n);
  for (int k = 7; k >= 1; k--) {
    if (k >= n) continue;
    acc = cmul(acc, w) + binom * wk;
    wk = cmul(wk, W);
    binom = binom * float(k) / float(n - k + 1);
  }
  return cmul(acc, w);
}

// powDelta in floatexp.
vec3 fePowDelta(vec3 W, vec3 w, int n) {
  vec3 acc = vec3(1.0, 0.0, 0.0);
  vec3 wk = W;
  float binom = float(n);
  for (int k = 7; k >= 1; k--) {
    if (k >= n) continue;
    acc = feAdd(feMul(acc, w), feMulS(wk, binom));
    wk = feMul(wk, W);
    binom = binom * float(k) / float(n - k + 1);
  }
  return feMul(acc, w);
}

// log(1 + x) and e^x − 1 without cancellation (GLSL has neither). GPU log, exp, sin and atan
// have an absolute error near 1e-7, so below |x| = 0.5 (0.2 for atan) series are used instead:
// beyond that the absolute error is small relative to the result. Truncation stays under 1e-9.
float log1pF(float x) {
  if (abs(x) >= 0.5) return log(1.0 + x);
  // 2 atanh(s), s = x / (2 + x): |s| ≤ 1/3, converges much faster than the plain series.
  float s = x / (2.0 + x);
  float s2 = s * s;
  return 2.0 * s * (1.0 + s2 * (1.0 / 3.0 + s2 * (0.2 + s2 * (1.0 / 7.0 + s2 * (1.0 / 9.0 + s2 * (1.0 / 11.0 + s2 * (1.0 / 13.0 + s2 / 15.0)))))));
}
float expm1F(float x) {
  if (abs(x) >= 0.5) return exp(x) - 1.0;
  return x * (1.0 + x * (0.5 + x * (1.0 / 6.0 + x * (1.0 / 24.0 + x * (1.0 / 120.0 + x * (1.0 / 720.0 + x * (1.0 / 5040.0 + x * (1.0 / 40320.0 + x / 362880.0))))))));
}
float sinSmall(float x) {
  if (abs(x) >= 0.5) return sin(x);
  float x2 = x * x;
  return x * (1.0 - x2 * (1.0 / 6.0 - x2 * (1.0 / 120.0 - x2 * (1.0 / 5040.0 - x2 * (1.0 / 362880.0 - x2 / 39916800.0)))));
}
float atanSmall(float y, float x) {
  float r = y / x;
  if (!(x > 0.0 && abs(r) < 0.2)) return atan(y, x);
  float r2 = r * r;
  return r * (1.0 - r2 * (1.0 / 3.0 - r2 * (0.2 - r2 * (1.0 / 7.0 - r2 * (1.0 / 9.0 - r2 * (1.0 / 11.0 - r2 * (1.0 / 13.0 - r2 / 15.0)))))));
}

// (W + w)^p − W^p for a non-integer p, principal branch (as cpow), without cancellation:
// W^p · (e^{p·log(1 + w/W)} − 1), with log1p and expm1 for the small parts. When W and W + w
// fall on the two sides of the branch cut (negative real axis), the angle is moved by a turn
// so the result matches cpow(W + w). The turn is found by comparing with the argument of W + w
// itself (off by ±2π exactly when crossing): a threshold on arg W + L.y cannot see the tiny
// angles of deep zoom next to π in float32.
vec2 powDeltaFrac(vec2 W, vec2 w, float p) {
  if (W == vec2(0.0)) return cpow(w, p);
  vec2 u = cdiv(w, W);
  vec2 L = vec2(0.5 * log1pF(2.0 * u.x + dot(u, u)), atanSmall(u.y, 1.0 + u.x));
  L.y -= TAU * floor((argP(W) + L.y - argP(W + w)) / TAU + 0.5);
  vec2 e = p * L;
  float em1 = expm1F(e.x);
  float sh = sinSmall(0.5 * e.y);
  vec2 E = vec2(em1 * (1.0 - 2.0 * sh * sh) - 2.0 * sh * sh, (em1 + 1.0) * sinSmall(e.y));
  return cmul(cpow(W, p), E);
}

// One perturbed step of type t: reference Z (before the step), pixel offset dz → new offset.
// C is the reference's c (Lambda needs it), dc the pixel's offset from it. abs() folds are
// exact through diffabs, the conjugate is linear: only the polynomial part needs powDelta.
vec2 perturbStep(vec2 Z, vec2 dz, vec2 C, vec2 dc, int t) {
  if (t == 8) {  // Lambda: c z (1 − z)
    vec2 zf = Z + dz;
    return cmul(C, cmul(dz, vec2(1.0, 0.0) - 2.0 * Z - dz)) + cmul(dc, cmul(zf, vec2(1.0, 0.0) - zf));
  }
  int n = t == 6 ? 2 : int(u_power + 0.5);
  vec2 W = Z;
  vec2 w = dz;
  if (t == 1) {                      // Burning Ship: |x| + i|y|
    W = abs(Z);
    w = vec2(diffabs(Z.x, dz.x), diffabs(Z.y, dz.y));
  } else if (t == 2) {               // Tricorn: conjugate
    W.y = -W.y;
    w.y = -w.y;
  } else if (t == 6) {               // Perpendicular: (|x| + iy)², conjugated
    W.x = abs(Z.x);
    w.x = diffabs(Z.x, dz.x);
  }
  // Non-integer exponent (never for Perpendicular, always squared).
  bool frac = t != 6 && abs(u_power - float(n)) > 1e-6;
  vec2 q = frac ? powDeltaFrac(W, w, u_power) : powDelta(W, w, n);
  if (t == 4 || t == 5) {
    vec2 P = W;
    if (frac) P = cpow(W, u_power);
    else for (int k = 1; k < 8; k++) if (k < n) P = cmul(P, W);
    q.x = diffabs(P.x, q.x);           // Celtic: |Re|
    if (t == 5) q.y = diffabs(P.y, q.y);  // Buffalo: |Re| + i|Im|
  } else if (t == 6) {
    q.y = -q.y;
  }
  return q + dc;
}

// perturbStep in floatexp (integer powers): Z the reference value, dz and dc offsets.
vec3 perturbStepFE(vec3 Z, vec3 dz, vec2 C, vec3 dc, int t) {
  if (t == 8) {  // Lambda: C dz (1 − 2Z − dz) + dc zf (1 − zf)
    vec3 one = vec3(1.0, 0.0, 0.0);
    vec3 zf = feAdd(Z, dz);
    vec3 q = feMulC(feMul(dz, feAdd(feAdd(one, feMulS(Z, -2.0)), feNeg(dz))), C);
    return feAdd(q, feMul(dc, feMul(zf, feAdd(one, feNeg(zf)))));
  }
  int n = t == 6 ? 2 : int(u_power + 0.5);
  vec3 W = Z;
  vec3 w = dz;
  if (t == 1) {                      // Burning Ship: |x| + i|y|
    W.xy = abs(Z.xy);
    w = feNorm(vec2(feDiffabs(Z.x, Z.z, dz.x, dz.z), feDiffabs(Z.y, Z.z, dz.y, dz.z)), dz.z);
  } else if (t == 2) {               // Tricorn: conjugate
    W.y = -W.y;
    w.y = -w.y;
  } else if (t == 6) {               // Perpendicular: (|x| + iy)², conjugated
    W.x = abs(Z.x);
    w = feNorm(vec2(feDiffabs(Z.x, Z.z, dz.x, dz.z), dz.y), dz.z);
  }
  vec3 q = fePowDelta(W, w, n);
  if (t == 4 || t == 5) {
    vec3 P = W;
    for (int k = 1; k < 8; k++) if (k < n) P = feMul(P, W);
    float qy = t == 5 ? feDiffabs(P.y, P.z, q.y, q.z) : q.y;
    q = feNorm(vec2(feDiffabs(P.x, P.z, q.x, q.z), qy), q.z);
  } else if (t == 6) {
    q.y = -q.y;
  }
  return feAdd(q, dc);
}

// --- double-float arithmetic (value = hi + lo); complex numbers as vec4(re.hi, re.lo, im.hi, im.lo)

// Every rounding-error term must survive the compiler: some drivers apply fast-math rewrites
// such as (a + b) − a → b, which zero them. bar() passes a value through an XOR with u_zero
// (0, unknown at compile time): an integer step the compiler cannot see through, so no
// expression is reassociated across it. (Multiplying by a uniform 1.0 was not enough.)
float bar(float x) { return uintBitsToFloat(floatBitsToUint(x) ^ u_zero); }
vec2 twoSum(float a, float b) {
  float s = bar(a + b);
  float bb = bar(s - a);
  return vec2(s, bar(a - bar(s - bb)) + bar(b - bb));
}
vec2 quickTwoSum(float a, float b) {
  float s = bar(a + b);
  return vec2(s, bar(b - bar(s - a)));
}
vec2 splitF(float a) {
  float t = bar(4097.0 * a);
  float hi = bar(t - bar(t - a));
  return vec2(hi, bar(a - hi));
}
vec2 twoProd(float a, float b) {
  float p = bar(a * b);
  vec2 A = splitF(a);
  vec2 B = splitF(b);
  return vec2(p, bar(bar(bar(bar(A.x * B.x) - p) + bar(A.x * B.y) + bar(A.y * B.x)) + bar(A.y * B.y)));
}
vec2 dfAdd(vec2 a, vec2 b) {
  vec2 s = twoSum(a.x, b.x);
  return quickTwoSum(s.x, bar(s.y + bar(a.y + b.y)));
}
vec2 dfMul(vec2 a, vec2 b) {
  vec2 p = twoProd(a.x, b.x);
  return quickTwoSum(p.x, bar(p.y + bar(bar(a.x * b.y) + bar(a.y * b.x))));
}
vec2 dfMulF(vec2 a, float b) {
  vec2 p = twoProd(a.x, b);
  return quickTwoSum(p.x, bar(p.y + bar(a.y * b)));
}
vec2 dfDiv(vec2 a, vec2 b) {
  float q1 = bar(a.x / b.x);
  vec2 r = dfAdd(a, -dfMul(b, vec2(q1, 0.0)));
  float q2 = bar(r.x / b.x);
  r = dfAdd(r, -dfMul(b, vec2(q2, 0.0)));
  float q3 = bar(r.x / b.x);
  return dfAdd(quickTwoSum(q1, q2), vec2(q3, 0.0));
}
vec2 dfSqrt(vec2 a) {
  if (a.x <= 0.0) return vec2(0.0);
  float x = sqrt(a.x);
  vec2 r = dfAdd(a, -twoProd(x, x));
  return quickTwoSum(x, r.x / (2.0 * x));
}
vec2 dfAbs(vec2 a) { return a.x < 0.0 ? -a : a; }

vec4 cAddD(vec4 a, vec4 b) { return vec4(dfAdd(a.xy, b.xy), dfAdd(a.zw, b.zw)); }
vec4 cMulD(vec4 a, vec4 b) {
  return vec4(dfAdd(dfMul(a.xy, b.xy), -dfMul(a.zw, b.zw)), dfAdd(dfMul(a.xy, b.zw), dfMul(a.zw, b.xy)));
}
vec4 cScaleD(vec4 a, float k) { return vec4(dfMulF(a.xy, k), dfMulF(a.zw, k)); }
vec4 cDivD(vec4 a, vec4 b) {
  vec2 den = dfAdd(dfMul(b.xy, b.xy), dfMul(b.zw, b.zw));
  vec4 num = cMulD(a, vec4(b.xy, -b.zw));
  return vec4(dfDiv(num.xy, den), dfDiv(num.zw, den));
}
vec4 cPowiD(vec4 z, int n) {
  vec4 r = z;
  for (int k = 1; k < 8; k++) if (k < n) r = cMulD(r, z);
  return r;
}
vec4 cD(vec2 z) { return vec4(z.x, 0.0, z.y, 0.0); }
vec2 cF(vec4 z) { return vec2(z.x + z.y, z.z + z.w); }

// cos and sin of a double-float angle, as vec4(cos, sin): reduced by quarter turns, then
// Taylor series with exact divisions (float coefficients like 1/6 would cost precision).
vec4 dfCosSin(vec2 a) {
  const vec2 HALF_PI = vec2(1.5707963705062866, -4.371139000186241e-8);
  float q = floor(a.x / HALF_PI.x + 0.5);
  vec2 r = dfAdd(a, -dfMulF(HALF_PI, q));
  vec2 r2 = dfMul(r, r);
  vec2 sn = r;
  vec2 cs = vec2(1.0, 0.0);
  vec2 ts = r;
  vec2 tc = vec2(1.0, 0.0);
  for (int k = 1; k <= 7; k++) {
    float fk = float(2 * k);
    ts = dfDiv(-dfMul(ts, r2), vec2(fk * (fk + 1.0), 0.0));
    tc = dfDiv(-dfMul(tc, r2), vec2((fk - 1.0) * fk, 0.0));
    sn = dfAdd(sn, ts);
    cs = dfAdd(cs, tc);
  }
  int quarter = int(mod(q, 4.0));
  if (quarter == 1) return vec4(-sn, cs);
  if (quarter == 2) return vec4(-cs, -sn);
  if (quarter == 3) return vec4(sn, -cs);
  return vec4(cs, sn);
}

// escapeStep in double-float (Phoenix's z₋₁ term is added by the caller).
vec4 escapeStepD(vec4 z, vec4 c, int t) {
  int n = int(u_power + 0.5);
  if (t == 13) {                     // Vortex
    vec2 r = dfSqrt(dfAdd(dfMul(z.xy, z.xy), dfMul(z.zw, z.zw)));
    z = cMulD(z, dfCosSin(dfMulF(r, u_twist)));
    return cAddD(cPowiD(z, n), c);
  }
  if (t == 7) return cAddD(cMulD(z, z), c);
  if (t == 8) return cMulD(c, cMulD(z, vec4(dfAdd(vec2(1.0, 0.0), -z.xy), -z.zw)));
  if (t == 9 || t == 10) {
    vec4 one = vec4(1.0, 0.0, 0.0, 0.0);
    vec4 c1 = cAddD(c, -one);
    vec4 c2 = cAddD(c, vec4(-2.0, 0.0, 0.0, 0.0));
    vec4 q;
    if (t == 9) {
      q = cDivD(cAddD(cMulD(z, z), c1), cAddD(cScaleD(z, 2.0), c2));
    } else {
      vec4 c12 = cMulD(c1, c2);
      vec4 z2 = cMulD(z, z);
      vec4 num = cAddD(cAddD(cMulD(z2, z), cScaleD(cMulD(c1, z), 3.0)), c12);
      vec4 den = cAddD(cAddD(cAddD(cScaleD(z2, 3.0), cScaleD(cMulD(c2, z), 3.0)), c12), one);
      q = cDivD(num, den);
    }
    return cMulD(q, q);
  }
  if (t == 6) {                      // Perpendicular
    vec4 w = vec4(dfAbs(z.xy), z.zw);
    w = cMulD(w, w);
    return cAddD(vec4(w.xy, -w.zw), c);
  }
  if (t == 1) z = vec4(dfAbs(z.xy), dfAbs(z.zw));
  else if (t == 2) z.zw = -z.zw;
  z = cPowiD(z, n);
  if (t == 4) z.xy = dfAbs(z.xy);
  else if (t == 5) z = vec4(dfAbs(z.xy), dfAbs(z.zw));
  return cAddD(z, c);
}

// Reference orbit entry m, stored as floatexp.
vec3 refF(int m) {
  return texelFetch(u_ref, ivec2(m % REF_TEX_WIDTH, m / REF_TEX_WIDTH), 0).xyz;
}
vec2 refZ(int m) { return feV(refF(m)); }

vec4 blaTexel(int t) { return texelFetch(u_bla, ivec2(t % REF_TEX_WIDTH, t / REF_TEX_WIDTH), 0); }

// Longest valid BLA skip from step m of an orbit of `len` entries whose table starts at entry
// tbase (bla.ts layout: level l has (len − 1) >> l entries, levels back to back), at most `room`
// steps. Returns the steps skipped, 0 when none applies; dz and the scaled derivative advance.
int blaSkip(int tbase, int m, int len, int room, inout vec3 dz, vec3 dc, inout vec2 der, inout vec2 dfdc, inout float derLog, bool track) {
  int E = len - 1;
  if (m >= E || (m & 1) != 0) return 0;
  float lz = dz.z + log2(length(dz.xy));
  for (int l = 17; l >= 1; l--) {
    int span = 1 << l;
    if ((m & (span - 1)) != 0 || m + span > E || span > room) continue;
    int start = 0;
    for (int k = 0; k < 17; k++) {
      if (k >= l) break;
      start += E >> k;
    }
    int at = (tbase + start + (m >> l)) * 3;
    vec4 h = blaTexel(at);  // log2 r (−1e30: never valid), exponent of A, exponent of B
    // lz is −∞ for dz = 0: an invalid entry must still fail.
    if (h.x < -1e29 || !(lz < h.x)) continue;
    vec4 a = blaTexel(at + 1);
    vec4 b = blaTexel(at + 2);
    mat2 A = mat2(a.xy, a.zw);
    mat2 B = mat2(b.xy, b.zw);
    dz = feAdd(feNorm(A * dz.xy, dz.z + h.y), feNorm(B * dc.xy, dc.z + h.z));
    if (track) {
      // der' = A der + B dfdc, the common factor 2^E moved into derLog.
      float e = max(max(h.y, h.z), 0.0);
      der = A * der * p2(h.y - e) + B * dfdc * p2(h.z - e);
      dfdc *= p2(-e);
      derLog += e * 0.69314718;
      float md = max(abs(der.x), abs(der.y));
      if (md > 1e10) {
        der /= md;
        dfdc /= md;
        derLog += log(md);
      }
    }
    return span;
  }
  return 0;
}

// Lighting and filament edges for an escaped point (z at escape, der = scaled dz/dc).
vec3 shade(vec3 col, vec2 z, vec2 der, float derLog) {
  // |z| and |der| can be far beyond sqrt(float max) at escape: normalise before any dot().
  float mz = max(abs(z.x), abs(z.y));
  vec2 zn = z / mz;
  float r = mz * length(zn);
  float md = max(abs(der.x), abs(der.y));
  vec2 dn = der / md;
  float lnDer = log(md * length(dn)) + derLog;
  // Distance estimate in pixels: |z| ln|z| / |dz/dc|; der carries a factor u_scale and e^derLog.
  float de = r * log(r) * exp(-lnDer) * 0.5 * u_resolution.y;
  // Height field = smooth iteration count. Its gradient points along z / der, and its slope per
  // pixel is about 1 / (de ln 2): steep ridges at the filaments, flat plains far from the set.
  vec2 g = normalize(transpose(g_jac) * normalize(cmul(zn, vec2(dn.x, -dn.y))));
  float slope = u_relief * 1.4427 / max(de, 0.05);
  vec3 nrm = normalize(vec3(g * min(slope, 40.0), 1.0));
  float diff = max(dot(nrm, u_lightDir), 0.0);
  float spec = pow(max(dot(reflect(-u_lightDir, nrm), vec3(0.0, 0.0, 1.0)), 0.0), 24.0);
  // Keep the flat plains at their palette colour: light only changes what is tilted.
  float flatLit = u_lightDir.z;
  vec3 lit = col * (0.3 + 0.9 * diff / max(flatLit, 0.2)) * 0.85 + u_gloss * spec;
  col = mix(col, lit, u_light);
  col *= mix(1.0, smoothstep(0.0, 1.5, de), u_edges);
  return col;
}

// p = absolute point (float32, fine for shallow views); d = offset from the view centre,
// which stays accurate at any zoom and is what perturbation iterates on.
vec3 shadeEscape(vec2 p, vec2 d) {
  vec2 jc = u_juliaC;
  // Double-float pixel position (centre hi + lo + offset).
  vec4 pD = vec4(dfAdd(vec2(u_center.x, u_centerLo.x), vec2(d.x, 0.0)), dfAdd(vec2(u_center.y, u_centerLo.y), vec2(d.y, 0.0)));
  // Burning Ship and Buffalo are conventionally drawn with the imaginary axis flipped (upright).
  vec2 jcLo = u_juliaCLo;
  // Perturbation offset: from the reference point (view centre − point + pixel offset), as
  // floatexp for extreme zooms and as a float otherwise.
  vec3 dF = feAdd(feNorm(g_dn * u_scaleM, u_scaleE), u_refOffset);
  if (u_type == 1 || u_type == 5) { p.y = -p.y; jc.y = -jc.y; jcLo.y = -jcLo.y; d.y = -d.y; pD.zw = -pD.zw; dF.y = -dF.y; }
  bool mirror = u_mirror && u_deep && dF.y < 0.0;
  if (mirror) { p.y = -p.y; d.y = -d.y; pD.zw = -pD.zw; dF.y = -dF.y; }
  vec2 dR = feV(dF);
  // Lambda's critical point is 1/2, sin's π/2, everyone else's is 0 (e^z has none: 0 gives c,
  // the orbit of its asymptotic value). Rational maps use the fixed start z₀ = 1 by convention;
  // root-finding types are drawn by shadeNewton.
  vec2 z = u_julia ? p : (u_type == 8 ? vec2(0.5, 0.0) : u_type == 14 ? vec2(0.25 * TAU, 0.0) : u_type == 18 ? vec2(1.0, 0.0) : vec2(0.0));
  vec2 zPrev = vec2(0.0);  // Phoenix
  vec2 c = u_julia ? jc : p;
  // Main cardioid and period-2 bulb of the classic Mandelbrot set are inside, known without
  // iterating (only where the colour does not depend on the orbit: smooth and stripes).
  if (u_type == 0 && !u_julia && !u_deep && !u_df && u_power == 2.0 && (u_colorMode == 0 || u_colorMode == 3 || u_colorMode == 4)) {
    float xq = c.x - 0.25;
    float q = xq * xq + c.y * c.y;
    vec2 b = c + vec2(1.0, 0.0);
    if (q * (q + xq) <= 0.25 * c.y * c.y || dot(b, b) <= 0.0625) return u_classify || u_nuOut ? vec3(0.0) : u_interior;
  }
  // Some maps keep bounded orbits beyond a small bailout: raise it so points are not misclassified.
  float bail = u_bailout;
  // Lambda: the filled Julia set reaches about 1 + 1/|λ| (repelling fixed point 1 − 1/λ).
  if (u_type == 8) bail = max(bail, 2.0 + 2.0 / max(length(c), 1e-3));
  // Phoenix: p·z₋₁ can pull an orbit back after |z| passed 2.
  if (u_type == 7) bail = max(bail, 2.0 + length(u_phoenixP));
  // Magnet grows like z²/4 (I) or z²/9 (II): small bailouts would cut returning orbits.
  if (u_type == 9 || u_type == 10) bail = max(bail, 100.0 + 3.0 * length(c));
  float bail2 = bail * bail;
  float trap = 1e20;
  float stripe = 0.0;
  float stripePrev = 0.0;
  int n = 0;
  bool escaped = false;
  bool converged = false;  // Magnet: reached the fixed point 1
  float convDist = 1.0;
  float prevDist = 1.0;    // Magnet: distance from 1 one step before convergence (well resolved)
  // dz/dc times u_scale (dz/dz0 for Julia), so it stays in float range at any zoom; when it
  // still grows large it is rescaled and the factor kept as a log.
  bool shade3d = (u_light > 0.0 || u_edges > 0.0) && u_type != 9 && u_type != 10;
  // The scale enters as mantissa, its exponent goes into derLog (it may be below float range).
  vec2 der = u_julia ? vec2(u_scaleM, 0.0) : vec2(0.0);
  vec2 dfdc = u_julia ? vec2(0.0) : vec2(u_scaleM, 0.0);  // ∂f/∂c, in the same scaled units
  vec2 derPrev = vec2(0.0);  // Phoenix
  float derLog = u_scaleE * 0.69314718;

  // Perturbation: z = Z_m + dz, with dz' = f(Z_m + dz) − f(Z_m) + dc (perturbStep). When z
  // gets closer to the critical point than dz (or the reference runs out) we rebase onto the
  // critical orbit: dz = z − critical point, m = 0 (Zhuoran's method, no glitches). Hybrid
  // rebases onto the critical orbit of the phase of the next step.
  vec2 dz = u_julia ? dR : vec2(0.0);
  vec2 dc = u_julia ? vec2(0.0) : dR;
  // Floatexp state of the extreme-zoom path.
  vec3 feZero = vec3(0.0, 0.0, FE_ZERO_E);
  vec3 dzF = u_julia ? dF : feZero;
  vec3 dcF = u_julia ? feZero : dF;
  vec2 C = u_julia ? jc : vec2(u_center.x, u_type == 1 || u_type == 5 ? -u_center.y : u_center.y);
  vec2 crit = u_type == 8 ? vec2(0.5, 0.0) : vec2(0.0);
  int base = 0;          // start of the orbit in use inside the texture
  int len = u_refLen;    // its length
  int m = 0;
  vec2 Z = refZ(0);      // critical point for Mandelbrot-like sets, the reference point for Julia
  vec3 ZF = refF(0);
  // The renderer leaves u_deep off when an orbit escapes at once (Julia: centre outside the
  // set, or c beyond the bailout): z and c above hold the plain float32 start values for that.
  bool deep = u_deep;
  // Double-float state (the plain z above stays the rounded value, for colouring and bailout).
  vec4 zD = u_julia ? pD : cD(z);
  vec4 cDf = u_julia ? vec4(jc.x, jcLo.x, jc.y, jcLo.y) : pD;
  vec4 phoenixD = vec4(u_phoenixP.x, u_phoenixPLo.x, u_phoenixP.y, u_phoenixPLo.y);
  vec4 zPrevD = vec4(0.0);

  int blaBase = 0;  // table of the orbit in use (BLA)
  // Periodicity check (Brent): state saved at step 0, then 4, 8, 16…
  // Plain path: (z, z₋₁) in cycA (z₋₁ stays 0 except for Phoenix); double-float: zD, zPrevD.
  vec4 cycA = u_df ? zD : vec4(z, zPrev);
  vec4 cycB = u_df ? zPrevD : vec4(0.0);
  int cycAt = 0;
  int cycNext = 4;
  int cycStep = u_type == 12 ? u_hybridLen : 1;
  for (int i = 0; i < MAX_ITER_CAP; i++) {
    if (i >= u_maxIter) break;
    // BLA: skip as many steps as one table entry allows (it updates the derivative too).
    int skip = 0;
    if (deep && u_blaOn) {
      vec3 dzT = u_ext ? dzF : feOf(dz);
      skip = blaSkip(blaBase, m, len, u_maxIter - i, dzT, dcF, der, dfdc, derLog, shade3d);
      if (skip > 0) {
        if (u_ext) dzF = dzT;
        else dz = feV(dzT);
        m += skip - 1;  // the step below adds the last one
        i += skip - 1;
      }
    }
    if (shade3d && skip == 0) {
      vec2 derNext = derStep(z, c, der, derPrev, dfdc, stepType(i));
      derPrev = der;
      der = derNext;
      // Rescale to ~1 before it can overflow (one step can grow it by bail^power).
      float md = max(abs(der.x), abs(der.y));
      if (md > 1e10) {
        der /= md;
        derPrev /= md;
        dfdc /= md;
        derLog += log(md);
      }
    }
    if (deep && u_ext) {
      if (skip == 0) dzF = perturbStepFE(ZF, dzF, C, dcF, stepType(i));
      m++;
      ZF = refF(base + m);
      vec3 zF = feAdd(ZF, dzF);
      z = feV(zF);
      vec3 eF = feAdd(zF, feOf(-crit));
      if (feLess(eF, dzF) || m >= len - 1) {
        int k = u_type == 12 ? (i + 1) % u_hybridLen : 0;
        dzF = eF;
        base = u_critStart[k];
        len = u_critLen[k];
        blaBase = u_critBla[k];
        m = 0;
        ZF = feOf(crit);
      }
    } else if (deep) {
      if (skip == 0) dz = perturbStep(Z, dz, C, dc, stepType(i));
      m++;
      Z = refZ(base + m);
      z = Z + dz;
      vec2 e = z - crit;
      if (dot(e, e) < dot(dz, dz) || m >= len - 1) {
        int k = u_type == 12 ? (i + 1) % u_hybridLen : 0;
        dz = e;
        base = u_critStart[k];
        len = u_critLen[k];
        blaBase = u_critBla[k];
        m = 0;
        Z = crit;
      }
    } else if (u_df) {
      vec4 zNext = escapeStepD(zD, cDf, stepType(i));
      if (u_type == 7) zNext = cAddD(zNext, cMulD(phoenixD, zPrevD));
      zPrevD = zD;
      zD = zNext;
      z = cF(zD);
    } else if (u_type == 7) {
      vec2 zNext = cmul(z, z) + c + cmul(u_phoenixP, zPrev);
      zPrev = z;
      z = zNext;
    } else {
      z = escapeStep(z, c, stepType(i));
    }
    n = i + 1;
    // Colours see the true orbit: the mirrored one conjugated back.
    vec2 zt = mirror ? vec2(z.x, -z.y) : z;
    if (u_colorMode == 1) {
      trap = min(trap, length(zt - u_trapPoint));
    } else if (u_colorMode == 2) {
      trap = min(trap, min(abs(zt.x - u_trapPoint.x), abs(zt.y - u_trapPoint.y)));
    } else if (u_colorMode == 3) {
      stripePrev = stripe;
      stripe += 0.5 + 0.5 * sin(u_stripeDensity * atan(zt.y, zt.x));
    }
    // Written so that NaN escapes too (sin/cos of a huge real part may give one).
    if (transcendental() ? !((u_type == 16 ? z.x : abs(z.y)) <= TRANS_BAIL) : dot(z, z) > bail2) { escaped = true; break; }
    // Magnet: z = 1 is an attracting fixed point (it catches most of the plane, far points
    // included): those orbits are coloured by how fast they get there, like Newton's basins.
    if (u_type == 9 || u_type == 10) {
      vec2 e = z - vec2(1.0, 0.0);
      prevDist = convDist;
      convDist = dot(e, e);
      if (convDist < MAGNET_TOL2) { converged = true; break; }
    }
    // Periodicity (Brent): the float orbit is back on exactly a state it had, so it repeats
    // forever and never escapes; a trap has already seen the whole cycle. Interior points
    // stop here instead of running every iteration. Phoenix also compares z₋₁, Hybrid only
    // whole sequences of steps. Not with perturbation: a pixel near the reference follows it
    // without rebasing, so its state (step m, dz) never repeats; BLA covers those interiors.
    if (!deep && (n & 3) == 0) {
      vec4 stA = u_df ? zD : vec4(z, zPrev);
      vec4 stB = u_df ? zPrevD : vec4(0.0);
      if (stA == cycA && stB == cycB && (n - cycAt) % cycStep == 0) break;
      if (n == cycNext) {
        cycA = stA;
        cycB = stB;
        cycAt = n;
        cycNext *= 2;
      }
    }
  }

  // Fractional part of the escape count: removes the banding of integer iterations.
  float frac = 0.0;
  if (escaped && transcendental()) {
    // One more step would take |z| from about TRANS_BAIL to |c|·e^TRANS_BAIL (halved for sin
    // and cos): where |z| sits on that range, in logs, is how far past the threshold it went.
    float lo = log(TRANS_BAIL);
    float hi = TRANS_BAIL + log(max(length(c), 1e-6)) - (u_type == 16 ? 0.0 : log(2.0));
    // log |z| without squaring: |z| reaches 1e23, its square overflows float32.
    float mz = max(abs(z.x), abs(z.y));
    float q = min(abs(z.x), abs(z.y)) / mz;
    float zl = log(mz) + 0.5 * log(1.0 + q * q);
    frac = clamp(1.0 - (zl - lo) / max(hi - lo, 1.0), 0.0, 1.0);
  } else if (escaped) {
    // Magnet's growth is log|z'| = 2 log|z| − log k (k = 4 or 9): measure from k, not from 1.
    float k = u_type == 9 ? 4.0 : u_type == 10 ? 9.0 : 1.0;
    frac = 1.0 - log(log(length(z) / k) / log(bail / k)) / log(max(degree(), 1.01));
    frac = clamp(frac, 0.0, 1.0);
  }
  float nu = float(n) - 1.0 + frac;
  // Position of ν on the histogram axis.
  float hx = clamp(log(nu + 1.0) / log(float(u_histIter) + 1.0), 0.0, 1.0);
  if (u_nuOut) {
    if (!escaped) return vec3(0.0);
    float v = floor(hx * 65535.0 + 0.5);
    return vec3(floor(v / 256.0) / 255.0, mod(v, 256.0) / 255.0, 1.0);
  }

  // Class 1 = escaped, 0 = inside: their boundary is the fractal measured by box counting.
  // Magnet's converged points are a third class (0.5).
  if (u_classify) return vec3(escaped ? 1.0 : converged ? 0.5 : 0.0, 0.0, 0.0);
  if (converged) {
    // Fractional count from the last distance still above the tolerance: the final one is
    // below float32 resolution around 1 (noise, or log(0)).
    float cnu = float(n) - 1.0 + clamp(log2(log(MAGNET_TOL2) / log(clamp(prevDist, MAGNET_TOL2, 0.999))), 0.0, 1.0);
    vec3 col = palette(u_colorFreq * log(cnu + 1.0) + u_colorOffset + 0.5);
    return col * (0.35 + 0.65 * exp(-0.04 * cnu));
  }

  vec3 col;
  if (u_colorMode == 1 || u_colorMode == 2) {
    // Orbit traps colour the interior too: that is where most of their structure lives.
    col = palette(u_colorFreq * -log(trap + 1e-6) * 0.5 + u_colorOffset);
    if (!escaped) return col * 0.55;
  } else if (!escaped) {
    return u_interior;
  } else if (u_colorMode == 3) {
    float avg = stripe / float(n);
    float avgPrev = n > 1 ? stripePrev / float(n - 1) : avg;
    col = palette(u_colorFreq * mix(avgPrev, avg, frac) * 2.0 + u_colorOffset);
  } else if (u_colorMode == 4 && u_histOn) {
    // Share of the escaped probe pixels with a lower count, interpolated between bins: every
    // colour of the palette covers about the same area, whatever the zoom.
    float b = hx * float(HIST_BINS) - 0.5;
    int i0 = clamp(int(floor(b)), 0, HIST_BINS - 1);
    int i1 = min(i0 + 1, HIST_BINS - 1);
    float cdf = mix(texelFetch(u_hist, ivec2(i0, 0), 0).r, texelFetch(u_hist, ivec2(i1, 0), 0).r, clamp(b - floor(b), 0.0, 1.0));
    col = palette(u_colorFreq * 1.25 * cdf + u_colorOffset);
  } else {
    col = palette(u_colorFreq * log(nu + 1.0) + u_colorOffset);
  }
  if (mirror) { z.y = -z.y; der.y = -der.y; }  // true z and dz/dc are the conjugates
  if (shade3d && max(abs(der.x), abs(der.y)) > 0.0) col = shade(col, z, der, derLog);
  return col;
}

// Lyapunov fractal (Markus): the logistic map x' = r x (1 − x) with r switching between a = Re p
// and b = Im p following the A/B sequence. λ = mean of log |r (1 − 2x)| after a warm-up: λ < 0 is
// order (an attracting cycle), λ > 0 chaos. Outside 0 < r ≤ 4 the orbit leaves [0, 1].
vec3 shadeLyapunov(vec2 p) {
  // Class 0.75: outside the map's domain, left out of box counting (its edge is not the fractal).
  if (!(p.x > 0.0 && p.x <= 4.0 && p.y > 0.0 && p.y <= 4.0)) return u_classify ? vec3(0.75, 0.0, 0.0) : u_interior;
  int warm = u_maxIter / 5;
  float x = 0.5;
  float sum = 0.0;
  float prod = 1.0;  // logs are taken in batches: one log per ~1e30 of product
  int k = 0;
  for (int i = 0; i < MAX_ITER_CAP; i++) {
    if (i >= u_maxIter) break;
    float r = ((u_lyapSeq >> uint(k)) & 1u) == 1u ? p.y : p.x;
    k = k + 1 == u_lyapLen ? 0 : k + 1;
    if (i >= warm) {
      prod *= abs(r * (1.0 - 2.0 * x));
      if (prod > 1e30 || prod < 1e-30) {
        sum += log(max(prod, 1e-37));  // 0: x hit 1/2 exactly, a superstable cycle
        prod = 1.0;
      }
    }
    x = r * x * (1.0 - x);
  }
  float lambda = (sum + log(max(prod, 1e-37))) / float(max(u_maxIter - warm, 1));
  if (u_classify) return vec3(lambda < 0.0 ? 0.0 : 1.0, 0.0, 0.0);
  if (lambda < 0.0) {
    // Order: palette by how stable, darkening towards λ = 0 so the edge of chaos shows.
    float t = -lambda;
    return palette(u_colorFreq * log(1.0 + 2.0 * t) + u_colorOffset) * (1.0 - exp(-4.0 * t));
  }
  // Chaos: the interior colour, tinted near the edge.
  return mix(u_interior, 0.35 * palette(u_colorOffset + 0.5), exp(-6.0 * lambda));
}

// Newton's (or Halley's, u_type 11) method on z^d - 1; with u_julia it becomes a Nova
// fractal (+c every step).
vec3 shadeNewton(vec2 p, vec2 pd) {
  bool halley = u_type == 11;
  bool householder = u_type == 19;
  float d = max(floor(u_power + 0.5), 2.0);
  vec2 z = p;
  float stepLen = 1.0;
  int n = 0;
  bool converged = false;
  vec4 zD = vec4(dfAdd(vec2(u_center.x, u_centerLo.x), vec2(pd.x, 0.0)), dfAdd(vec2(u_center.y, u_centerLo.y), vec2(pd.y, 0.0)));

  for (int i = 0; i < MAX_ITER_CAP; i++) {
    if (i >= u_maxIter) break;
    if (u_df) {
      vec4 zd1 = cPowiD(zD, int(d) - 1);
      vec4 f = cAddD(cMulD(zd1, zD), vec4(-1.0, 0.0, 0.0, 0.0));
      vec4 df = cScaleD(zd1, d);
      vec4 stepN = cDivD(f, df);
      if (halley) {
        vec4 ddf = cScaleD(cDivD(df, zD), d - 1.0);
        stepN = cDivD(f, cAddD(df, -cScaleD(cMulD(stepN, ddf), 0.5)));
      } else if (householder) {
        vec4 ddf = cScaleD(cDivD(df, zD), d - 1.0);
        vec4 dddf = cScaleD(cDivD(ddf, zD), d - 2.0);
        vec4 f2 = cMulD(f, f);
        vec4 num = cMulD(f, cAddD(cScaleD(cMulD(df, df), 2.0), -cMulD(f, ddf)));
        vec4 den = cAddD(
          cAddD(cScaleD(cMulD(cMulD(df, df), df), 2.0), cScaleD(cMulD(cMulD(f, df), ddf), -2.0)),
          cScaleD(cMulD(f2, dddf), 1.0 / 3.0)
        );
        stepN = cDivD(num, den);
      }
      vec4 dzD = cAddD(cScaleD(stepN, u_relax), u_julia ? -vec4(u_juliaC.x, u_juliaCLo.x, u_juliaC.y, u_juliaCLo.y) : vec4(0.0));
      zD = cAddD(zD, -dzD);
      z = cF(zD);
      n = i + 1;
      stepLen = length(cF(dzD));
      if (stepLen < NEWTON_TOL) { converged = true; break; }
      continue;
    }
    vec2 zd1 = cpow(z, d - 1.0);
    vec2 f = cmul(zd1, z) - vec2(1.0, 0.0);
    vec2 df = d * zd1;
    vec2 stepN = cdiv(f, df);
    if (halley) {
      // Halley: f / (f' − f f'' / (2 f')), with f'' = d (d − 1) z^(d−2) = (d − 1) f' / z.
      vec2 ddf = (d - 1.0) * cdiv(df, z);
      stepN = cdiv(f, df - 0.5 * cmul(stepN, ddf));
    } else if (householder) {
      // Householder's method (order 4) for z^d − 1:
      // f (2 f'^2 − f f'') / (2 f'^3 − 2 f f' f'' + f^2 f''' / 3).
      vec2 ddf = (d - 1.0) * cdiv(df, z);
      vec2 dddf = (d - 2.0) * cdiv(ddf, z);
      vec2 f2 = cmul(f, f);
      vec2 num = cmul(f, 2.0 * cmul(df, df) - cmul(f, ddf));
      vec2 den = 2.0 * cmul(cmul(df, df), df) - 2.0 * cmul(cmul(f, df), ddf) + (1.0 / 3.0) * cmul(f2, dddf);
      stepN = cdiv(num, den);
    }
    // Nova adds c every step, so convergence is measured on the actual move of z.
    vec2 dz = u_relax * stepN - (u_julia ? u_juliaC : vec2(0.0));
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
  // Smooth iteration count: Newton converges quadratically, Halley cubically.
  float nu = float(n) - log(max(log(max(stepLen, 1e-30)) / log(NEWTON_TOL), 1.0)) / log(householder ? 4.0 : halley ? 3.0 : 2.0);
  vec3 col = palette(root / d + 0.03 * u_colorFreq * nu + u_colorOffset);
  return col * (0.25 + 0.75 * exp(-0.12 * u_colorFreq * nu));
}

// Guide pixels where the colour is linear across the 3×3 neighbourhood (centre = mean of each
// opposite pair, per channel, within this) are smooth: the mean of their samples is the centre
// value, so supersampling them changes nothing. Edges, filaments and noise fail the test.
const float GUIDE_TOL = 2.0 / 255.0;

vec3 guideAt(ivec2 q) {
  return texelFetch(u_guide, clamp(q, ivec2(0), textureSize(u_guide, 0) - 1), 0).rgb;
}

void main() {
  if (u_guideOn) {
    ivec2 gp = ivec2(gl_FragCoord.xy + u_offset) - u_guideOrigin;
    vec3 c0 = guideAt(gp);
    vec3 dev = abs(c0 - 0.5 * (guideAt(gp + ivec2(-1, 0)) + guideAt(gp + ivec2(1, 0))));
    dev = max(dev, abs(c0 - 0.5 * (guideAt(gp + ivec2(0, -1)) + guideAt(gp + ivec2(0, 1)))));
    dev = max(dev, abs(c0 - 0.5 * (guideAt(gp + ivec2(-1, -1)) + guideAt(gp + ivec2(1, 1)))));
    dev = max(dev, abs(c0 - 0.5 * (guideAt(gp + ivec2(-1, 1)) + guideAt(gp + ivec2(1, -1)))));
    if (max(dev.r, max(dev.g, dev.b)) < GUIDE_TOL) {
      outColor = vec4(c0, 1.0);
      return;
    }
  }
  float cs = cos(u_rotation);
  float sn = sin(u_rotation);
  vec3 col = vec3(0.0);

  for (int sy = 0; sy < 4; sy++) {
    if (sy >= u_samples) break;
    for (int sx = 0; sx < 4; sx++) {
      if (sx >= u_samples) break;
      vec2 jitter = (vec2(sx, sy) + 0.5) / float(u_samples) - 0.5;
      vec2 uv = (gl_FragCoord.xy + u_offset + jitter - 0.5 * u_resolution) / u_resolution.y * 2.0;
      mat2 jac = mat2(cs, sn, -sn, cs);  // view rotation (column-major)
      vec2 d = jac * uv;
      if (u_kaleido > 1) {
        // Fold the plane into one mirrored wedge around the view centre: rotate back by whole
        // wedges, then reflect across the wedge's middle line if past it.
        float wedge = TAU / float(u_kaleido);
        float a0 = atan(d.y, d.x);
        float a = mod(a0, wedge);
        float k = a - a0;
        mat2 fold = mat2(cos(k), sin(k), -sin(k), cos(k));
        if (a > 0.5 * wedge) fold = mat2(cos(wedge), sin(wedge), sin(wedge), -cos(wedge)) * fold;
        d = fold * d;
        jac = fold * jac;
      }
      g_dn = d;
      d *= u_scale;
      // Burning Ship and Buffalo flip y inside shadeEscape.
      g_jac = (u_type == 1 || u_type == 5) ? mat2(1.0, 0.0, 0.0, -1.0) * jac : jac;
      vec2 p = u_center + d;
      col += (u_type == 3 || u_type == 11 || u_type == 19) ? shadeNewton(p, d) : u_type == 17 ? shadeLyapunov(p) : shadeEscape(p, d);
    }
  }

  outColor = vec4(clamp(col / float(u_samples * u_samples), 0.0, 1.0), 1.0);
}
