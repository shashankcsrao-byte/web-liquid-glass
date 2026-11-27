// Ray-marched 3D glass body: Snell refraction per colour channel (dispersion),
// total internal reflection inside the body, Fresnel reflection, thin-film iridescence.

import { BACKDROP_GLSL } from './backdrop.js';

export const SHAPE_COUNT = 5; // disc, pill, sphere, drop, lens

export const GLASS3D_FS = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform vec2 uRes;
uniform mat3 uRot;
uniform float uW[${SHAPE_COUNT}];
uniform float uLiquid;
uniform float uWobble;
uniform float uDisp;
uniform float uIris;
uniform float uIor;
uniform float uScale;
uniform vec3 uAbsorb;

${BACKDROP_GLSL}

const float PLANE_Z = -2.2;
const float BOUND_R = 1.55;
const float PLANE_UV = 0.42;

vec3 sceneBg(vec3 ro, vec3 rd) {
  if (rd.z < -0.02) {
    vec3 hit = ro + rd * ((PLANE_Z - ro.z) / rd.z);
    return backdrop(vec2(hit.x * PLANE_UV / uAspect + 0.5, 0.5 - hit.y * PLANE_UV));
  }
  return backdrop(vec2(rd.x * 0.5 / uAspect + 0.5, 0.5 - rd.y * 0.5)) * 0.3;
}

vec3 env(vec3 rd) {
  vec3 col = backdrop(vec2(rd.x * 0.45 / uAspect + 0.5, 0.5 - rd.y * 0.45)) * 0.35;
  col += vec3(0.02, 0.04, 0.08) * (0.5 + 0.5 * rd.y);
  col += vec3(1.0) * pow(max(dot(rd, normalize(vec3(-0.55, 0.65, 0.55))), 0.0), 60.0) * 3.0;
  col += vec3(0.6, 0.75, 1.0) * pow(max(dot(rd, normalize(vec3(0.7, -0.3, 0.6))), 0.0), 12.0) * 0.5;
  return col;
}

float smax(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0) / k;
  return max(a, b) + h * h * k * 0.25;
}

float sdDisc(vec3 p) {
  vec2 d = vec2(length(p.xy) - 0.72, abs(p.z) - 0.04);
  return min(max(d.x, d.y), 0.0) + length(max(d, 0.0)) - 0.24;
}
float sdPill(vec3 p) { p.x -= clamp(p.x, -0.62, 0.62); return length(p) - 0.4; }
float sdSphere(vec3 p) { return length(p) - 0.82; }
float sdDrop(vec3 p) {
  p.y += 0.42;
  float r1 = 0.62, r2 = 0.1, h = 1.05;
  float b = (r1 - r2) / h;
  float a = sqrt(1.0 - b * b);
  vec2 q = vec2(length(p.xz), p.y);
  float k = dot(q, vec2(-b, a));
  if (k < 0.0) return length(q) - r1;
  if (k > a * h) return length(q - vec2(0.0, h)) - r2;
  return dot(q, vec2(a, b)) - r1;
}
float sdLens(vec3 p) {
  const float R = 1.6, C = 1.34;
  return smax(length(p - vec3(0.0, 0.0, -C)) - R, length(p - vec3(0.0, 0.0, C)) - R, 0.1);
}

float liquidField(vec3 p) {
  float t = uTime;
  return sin(p.x * 4.1 + t * 1.3) * sin(p.y * 3.7 - t * 1.1) * sin(p.z * 3.3 + t * 0.9)
       + 0.5 * sin(p.x * 7.3 - t * 1.7 + p.z * 2.0) * sin(p.y * 6.1 + t * 1.4);
}

float map(vec3 p) {
  vec3 q = uRot * p / uScale;
  q.y /= 1.0 + uWobble;
  q.xz /= 1.0 - uWobble * 0.5;
  float d = 0.0;
  if (uW[0] > 0.001) d += uW[0] * sdDisc(q);
  if (uW[1] > 0.001) d += uW[1] * sdPill(q);
  if (uW[2] > 0.001) d += uW[2] * sdSphere(q);
  if (uW[3] > 0.001) d += uW[3] * sdDrop(q);
  if (uW[4] > 0.001) d += uW[4] * sdLens(q);
  float liquid = uLiquid + abs(uWobble) * 1.5;
  if (liquid > 0.001) d += liquid * 0.055 * liquidField(q);
  return d * uScale;
}

vec3 calcNormal(vec3 p) {
  const vec2 e = vec2(0.0015, -0.0015);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}

float trace(vec3 ro, vec3 rd) {
  float r = BOUND_R * uScale;
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  float disc = b * b - c;
  if (disc < 0.0) return -1.0;
  float t = max(-b - sqrt(disc), 0.0);
  float tMax = -b + sqrt(disc);
  for (int i = 0; i < 96; i++) {
    float d = map(ro + rd * t);
    if (d < 0.0008) return t;
    t += d * 0.8;
    if (t > tMax) break;
  }
  return -1.0;
}

vec3 throughGlass(vec3 pos, vec3 rd, vec3 n, float ior) {
  vec3 dir = refract(rd, n, 1.0 / ior);
  vec3 p = pos - n * 0.003;
  float travel = 0.0;
  for (int bounce = 0; bounce < 3; bounce++) {
    float t = 0.006;
    for (int i = 0; i < 40; i++) {
      float d = -map(p + dir * t);
      if (d < 0.0008) break;
      t += max(d * 0.85, 0.003);
      if (t > 3.0) break;
    }
    p += dir * t;
    travel += t;
    vec3 inward = -calcNormal(p);
    vec3 outDir = refract(dir, inward, ior);
    if (dot(outDir, outDir) < 1e-5) {          // total internal reflection
      dir = reflect(dir, inward);
      p += inward * 0.003;
      continue;
    }
    return sceneBg(p - inward * 0.003, outDir) * exp(-travel * uAbsorb);
  }
  return sceneBg(p, dir) * 0.5;
}

void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5 * uRes) / uRes.y;
  vec3 ro = vec3(0.0, 0.0, 3.6);
  vec3 rd = normalize(vec3(uv, -1.75));
  float t = trace(ro, rd);
  vec3 col;
  if (t < 0.0) {
    col = sceneBg(ro, rd);
  } else {
    vec3 pos = ro + rd * t;
    vec3 n = calcNormal(pos);
    float ndv = clamp(dot(n, -rd), 0.0, 1.0);
    float fres = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
    // One call site in a loop keeps the shader small: three inlined copies compile very slowly.
    vec3 refr = vec3(0.0);
    for (int c = 0; c < 3; c++) {
      vec3 channel = throughGlass(pos, rd, n, uIor + (float(c) - 1.0) * uDisp);
      refr[c] = channel[c];
    }
    vec3 film = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + (1.0 - ndv) * 1.6 + pos.y * 0.25 + uTime * 0.04));
    vec3 refl = env(reflect(rd, n)) * mix(vec3(1.0), film * 1.8, uIris);
    col = mix(refr, refl, fres);
    col += film * uIris * 0.18 * pow(1.0 - ndv, 2.0);
    col += vec3(0.6, 0.78, 1.0) * pow(1.0 - ndv, 4.0) * 0.3;
  }
  col = 1.0 - exp(-col * 1.35);
  col *= 1.0 - 0.22 * dot(uv, uv);
  outColor = vec4(col, 1.0);
}
`;
