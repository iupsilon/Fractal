#version 300 es
precision highp float;

out vec4 outColor;

uniform vec2 u_resolution;
uniform vec2 u_offset;
uniform vec3 u_palA;
uniform vec3 u_palB;
uniform vec3 u_palC;
uniform vec3 u_palD;
uniform vec3 u_interior;
uniform float u_colorFreq;
uniform float u_colorOffset;
uniform float u_yaw;
uniform float u_pitch;
uniform float u_distance;
uniform int u_shape;
uniform float u_scaleParam;
uniform int u_iter;
uniform int u_steps;
uniform vec4 u_quatC;

const float TAU = 6.28318530718;

vec3 palette(float t) {
  return u_palA + u_palB * cos(TAU * (u_palC * t + u_palD));
}

vec4 qsqr(vec4 q) {
  return vec4(
    q.x * q.x - q.y * q.y - q.z * q.z - q.w * q.w,
    2.0 * q.x * q.y,
    2.0 * q.x * q.z,
    2.0 * q.x * q.w
  );
}

float deMandelbulb(vec3 pos, out float trap) {
  vec3 z = pos;
  float dr = 1.0;
  float r = 0.0;
  trap = 0.0;
  for (int i = 0; i < 16; i++) {
    if (i >= u_iter) break;
    r = length(z);
    if (r > 2.0) break;
    trap = float(i) / float(max(u_iter, 1));
    float theta = acos(clamp(z.z / max(r, 1e-7), -1.0, 1.0));
    float phi = atan(z.y, z.x);
    float p = 8.0;
    dr = pow(r, p - 1.0) * p * dr + 1.0;
    float st = sin(theta * p);
    float ct = cos(theta * p);
    float sp = sin(phi * p);
    float cp = cos(phi * p);
    z = pow(r, p) * vec3(st * cp, st * sp, ct) + pos;
  }
  r = max(length(z), 1e-6);
  return 0.5 * log(r) * r / max(dr, 1e-8);
}

float deMandelbox(vec3 pos, out float trap) {
  vec3 z = pos;
  float dr = 1.0;
  float s = u_scaleParam;
  trap = 0.0;
  float r = length(z);
  for (int i = 0; i < 16; i++) {
    if (i >= u_iter) break;
    if (r > 6.0) break;
    trap = float(i) / float(max(u_iter, 1));
    z = clamp(z, vec3(-1.0), vec3(1.0)) * 2.0 - z;
    float r2 = dot(z, z);
    if (r2 < 0.25) {
      z *= 4.0;
      dr *= 4.0;
    } else if (r2 < 1.0) {
      float k = 1.0 / max(r2, 1e-6);
      z *= k;
      dr *= k;
    }
    z = s * z + pos;
    dr = dr * abs(s) + 1.0;
    r = length(z);
  }
  return r / max(abs(dr), 1e-8);
}

float deMenger(vec3 pos, out float trap) {
  // Cube [-1, 1] with recursively carved central cross; distance = maximum of constraints.
  float d = max(abs(pos.x), max(abs(pos.y), abs(pos.z))) - 1.0;
  float s = 1.0;
  trap = 0.5 + 0.25 * sin(pos.x * 3.0 + pos.y * 4.0 + pos.z * 2.0);
  for (int i = 0; i < 10; i++) {
    if (i >= u_iter) break;
    vec3 a = mod(pos * s, 2.0) - 1.0;
    s *= 3.0;
    vec3 r = abs(1.0 - 3.0 * abs(a));
    float da = max(r.x, r.y);
    float db = max(r.y, r.z);
    float dc = max(r.z, r.x);
    float c = (min(da, min(db, dc)) - 1.0) / s;
    d = max(d, c);
  }
  return d;
}

float deQuatJulia(vec3 pos, out float trap) {
  vec4 z = vec4(pos, 0.0);
  float dr = 1.0;
  float r = 0.0;
  trap = 0.0;
  for (int i = 0; i < 16; i++) {
    if (i >= u_iter) break;
    r = length(z);
    if (r > 2.0) break;
    trap = float(i) / float(max(u_iter, 1));
    dr *= 2.0 * r;
    z = qsqr(z) + u_quatC;
  }
  r = max(length(z), 1e-6);
  return 0.5 * log(r) * r / max(dr, 1e-8);
}

float map(vec3 pos, out float trap) {
  if (u_shape == 0) return deMandelbulb(pos, trap);
  if (u_shape == 1) return deMandelbox(pos, trap);
  if (u_shape == 2) return deMenger(pos, trap);
  return deQuatJulia(pos, trap);
}

vec3 calcNormal(vec3 p, float eps) {
  float dummy;
  const vec2 k = vec2(1.0, -1.0);
  return normalize(
    k.xyy * map(p + k.xyy * eps, dummy) +
    k.yyx * map(p + k.yyx * eps, dummy) +
    k.yxy * map(p + k.yxy * eps, dummy) +
    k.xxx * map(p + k.xxx * eps, dummy)
  );
}

void main() {
  // Export renders tiles into a smaller canvas: offset is the tile origin in the full image.
  vec2 uv = (gl_FragCoord.xy + u_offset - 0.5 * u_resolution) / u_resolution.y;
  float yaw = u_yaw;
  float pitch = clamp(u_pitch, -1.48, 1.48);
  vec3 ro = u_distance * vec3(cos(pitch) * sin(yaw), sin(pitch), cos(pitch) * cos(yaw));
  vec3 ta = vec3(0.0);
  vec3 ww = normalize(ta - ro);
  vec3 uu = normalize(cross(ww, vec3(0.0, 1.0, 0.0)));
  vec3 vv = cross(uu, ww);
  // Focal 1.25: at the default distance 3.2 the fractal fills ~80% of the view height.
  vec3 rd = normalize(uv.x * uu + uv.y * vv + 1.25 * ww);

  float t = 0.0;
  float tMax = u_distance + 4.0;
  bool hit = false;
  float trap = 0.0;
  int usedSteps = 0;
  for (int i = 0; i < 200; i++) {
    if (i >= u_steps) break;
    vec3 pos = ro + rd * t;
    float d = map(pos, trap);
    usedSteps = i + 1;
    if (d < 0.0007 * max(t, 1.0)) {
      hit = true;
      break;
    }
    t += max(d * 0.82, 0.0005);
    if (t > tMax) break;
  }

  vec3 bg = u_interior;
  if (!hit) {
    // Subtle vignette / glow around the silhouette.
    float v = 1.0 - 0.35 * dot(uv, uv);
    outColor = vec4(bg * max(v, 0.0), 1.0);
    return;
  }

  vec3 p = ro + rd * t;
  float dummy;
  map(p, dummy);
  float eps = max(0.0006, 0.0012 * t);
  vec3 n = calcNormal(p, eps);
  vec3 base = palette(trap * u_colorFreq * 2.0 + u_colorOffset);
  base = clamp(base, 0.0, 1.0);

  // Key light, fill light and specular.
  vec3 l1 = normalize(vec3(0.55, 0.8, 0.45));
  vec3 l2 = normalize(vec3(-0.6, -0.2, 0.7));
  float diff = max(dot(n, l1), 0.0);
  float fill = max(dot(n, l2), 0.0);
  vec3 hal = normalize(l1 - rd);
  float spec = pow(max(dot(n, hal), 0.0), 36.0) * 0.45;
  float rim = pow(1.0 - max(dot(n, -rd), 0.0), 3.0) * 0.3;
  float ao = clamp(1.0 - float(usedSteps) / float(max(u_steps, 1)) * 0.55, 0.45, 1.0);
  vec3 col = base * (0.28 + 0.85 * diff + 0.25 * fill) * ao + vec3(spec + rim);
  // Distance fog blends far layers into the background.
  float fog = clamp((t - (u_distance - 1.0)) / 3.0, 0.0, 0.45);
  col = mix(col, bg, fog);
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
