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
                             // 5 Buffalo, 6 Perpendicular, 7 Phoenix, 8 Lambda, 9 Magnet I,
                             // 10 Magnet II, 11 Halley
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

// 3D look (escape-time only). The orbit derivative dz/dc gives the direction of the potential's
// gradient, used as a surface normal (embossed, metallic look) and for the distance estimate.
uniform float u_light;       // 0 = flat, 1 = full lighting
uniform vec3 u_lightDir;     // unit vector towards the light (z = up, out of the screen)
uniform float u_relief;      // how steep the surface looks
uniform float u_gloss;       // specular highlight strength
uniform float u_edges;       // darkening of thin filaments from the distance estimate
uniform int u_kaleido;       // mirror symmetry around the view centre (1 = off)

const int MAX_ITER_CAP = 100000;  // matches effectiveIter() cap in deep.ts
const int REF_TEX_WIDTH = 2048;   // matches deep.ts
const float TAU = 6.28318530718;
const float NEWTON_TOL = 1e-5;
const float MAGNET_TOL2 = 1e-10;  // squared distance from 1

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

// Degree that drives escape growth (smooth colouring). Perpendicular, Phoenix, Lambda, Magnet: 2.
float degree() {
  return (u_type >= 6 && u_type <= 10) ? 2.0 : u_power;
}

// One step of the escape-time map (Phoenix is handled by the caller: it needs z₋₁).
vec2 escapeStep(vec2 z, vec2 c) {
  if (u_type == 6) return vec2(z.x * z.x - z.y * z.y, -2.0 * abs(z.x) * z.y) + c;  // Perpendicular
  if (u_type == 8) return cmul(c, cmul(z, vec2(1.0, 0.0) - z));                   // Lambda: λ z (1 − z)
  if (u_type == 9) {                                                              // Magnet I
    vec2 q = cdiv(cmul(z, z) + c - vec2(1.0, 0.0), 2.0 * z + c - vec2(2.0, 0.0));
    return cmul(q, q);
  }
  if (u_type == 10) {                                                             // Magnet II
    vec2 c1 = c - vec2(1.0, 0.0);
    vec2 c2 = c - vec2(2.0, 0.0);
    vec2 c12 = cmul(c1, c2);
    vec2 z2 = cmul(z, z);
    vec2 num = cmul(z2, z) + 3.0 * cmul(c1, z) + c12;
    vec2 den = 3.0 * z2 + 3.0 * cmul(c2, z) + c12 + vec2(1.0, 0.0);
    vec2 q = cdiv(num, den);
    return cmul(q, q);
  }
  if (u_type == 1) z = abs(z);           // Burning Ship
  else if (u_type == 2) z.y = -z.y;      // Tricorn (conjugate)
  z = (u_power == 2.0) ? vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) : cpow(z, u_power);
  if (u_type == 4) z.x = abs(z.x);       // Celtic: |Re(zᵖ)|
  else if (u_type == 5) z = abs(z);      // Buffalo: |Re(zᵖ)| + i|Im(zᵖ)|
  return z + c;
}

// Screen → complex-plane linear map of the current sample (rotation, kaleidoscope reflection,
// Burning Ship/Buffalo flip). Lighting maps the complex-plane gradient back with its transpose,
// so the light direction is in screen space whatever the view.
mat2 g_jac = mat2(1.0);

// Derivative of one step w.r.t. the parameter, using z before the step: der' = f'(z) der + s,
// with s = ∂f/∂c (scaled, 0 for Julia sets). Exact for holomorphic maps; for the abs() variants
// the holomorphic formula is a good-looking approximation.
vec2 derStep(vec2 z, vec2 c, vec2 der, vec2 derPrev, vec2 s) {
  if (u_type == 7) return 2.0 * cmul(z, der) + cmul(u_phoenixP, derPrev) + s;  // Phoenix: + p·z₋₁
  if (u_type == 8) return cmul(cmul(c, vec2(1.0, 0.0) - 2.0 * z), der) + cmul(s, cmul(z, vec2(1.0, 0.0) - z));
  if (u_power == 2.0 || u_type >= 6) return 2.0 * cmul(z, der) + s;
  return u_power * cmul(cpow(z, u_power - 1.0), der) + s;
}

vec2 refZ(int m) {
  return texelFetch(u_ref, ivec2(m % REF_TEX_WIDTH, m / REF_TEX_WIDTH), 0).xy;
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
  vec2 der = u_julia ? vec2(u_scale, 0.0) : vec2(0.0);
  vec2 dfdc = u_julia ? vec2(0.0) : vec2(u_scale, 0.0);  // ∂f/∂c, in the same scaled units
  vec2 derPrev = vec2(0.0);  // Phoenix
  float derLog = 0.0;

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
    if (shade3d) {
      vec2 derNext = derStep(z, c, der, derPrev, dfdc);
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
    // Magnet: z = 1 is an attracting fixed point (it catches most of the plane, far points
    // included): those orbits are coloured by how fast they get there, like Newton's basins.
    if (u_type == 9 || u_type == 10) {
      vec2 e = z - vec2(1.0, 0.0);
      prevDist = convDist;
      convDist = dot(e, e);
      if (convDist < MAGNET_TOL2) { converged = true; break; }
    }
  }

  // Fractional part of the escape count: removes the banding of integer iterations.
  float frac = 0.0;
  if (escaped) {
    // Magnet's growth is log|z'| = 2 log|z| − log k (k = 4 or 9): measure from k, not from 1.
    float k = u_type == 9 ? 4.0 : u_type == 10 ? 9.0 : 1.0;
    frac = 1.0 - log(log(length(z) / k) / log(bail / k)) / log(max(degree(), 1.01));
    frac = clamp(frac, 0.0, 1.0);
  }
  float nu = float(n) - 1.0 + frac;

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
  } else {
    col = palette(u_colorFreq * log(nu + 1.0) + u_colorOffset);
  }
  if (shade3d && max(abs(der.x), abs(der.y)) > 0.0) col = shade(col, z, der, derLog);
  return col;
}

// Newton's (or Halley's, u_type 11) method on z^d - 1; with u_julia it becomes a Nova
// fractal (+c every step).
vec3 shadeNewton(vec2 p) {
  bool halley = u_type == 11;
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
    vec2 stepN = cdiv(f, df);
    if (halley) {
      // Halley: f / (f' − f f'' / (2 f')), with f'' = d (d − 1) z^(d−2) = (d − 1) f' / z.
      vec2 ddf = (d - 1.0) * cdiv(df, z);
      stepN = cdiv(f, df - 0.5 * cmul(stepN, ddf));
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
  float nu = float(n) - log(max(log(max(stepLen, 1e-30)) / log(NEWTON_TOL), 1.0)) / log(halley ? 3.0 : 2.0);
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
      // Burning Ship and Buffalo flip y inside shadeEscape.
      g_jac = (u_type == 1 || u_type == 5) ? mat2(1.0, 0.0, 0.0, -1.0) * jac : jac;
      vec2 p = u_center + d;
      col += (u_type == 3 || u_type == 11) ? shadeNewton(p) : shadeEscape(p, d);
    }
  }

  outColor = vec4(clamp(col / float(u_samples * u_samples), 0.0, 1.0), 1.0);
}
