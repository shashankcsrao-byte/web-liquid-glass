// Fragment shader for flat (2.5D) glass: rounded shapes and glass text melted
// together with a smooth union. Refraction zone + IOR + direction mix, per-channel
// dispersion, frost and edge blur, an edge-light model (softness, width, wrap,
// back light, inner rim, glint), feather, opacity, and a shadow cast away from the light.

import { BACKDROP_GLSL } from './backdrop.js';

export const MAX_SHAPES = 12;

export const FLAT_FS = `#version 300 es
precision highp float;
#define MAX_SHAPES ${MAX_SHAPES}
in vec2 vUv;
out vec4 outColor;

uniform vec2 uRes;
uniform float uDpr;
uniform int uCount;
uniform vec4 uShapeA[MAX_SHAPES]; // centerX, centerY, halfW, halfH (device px, y down)
uniform vec4 uShapeB[MAX_SHAPES]; // cornerRadius, angle, frost override (-1 = global), bevel override px (<=0 = global)
uniform sampler2D uTextMask;     // blurred text coverage, 0.5 = edge
uniform int uHasText;
uniform float uTextBlur;         // blur radius of the text mask, device px
uniform vec2 uLight;             // unit vector toward the light, y down
uniform int uDrawBackdrop;

uniform float uRefraction, uIor, uZone, uBevel, uNormalMix, uDispersion, uFrost, uEdgeBlur, uQuality;
uniform float uRim, uSoftness, uEdgeWidth, uWrap, uBackLight, uRimLight, uRimWidth, uGlint, uGlintSize;
uniform float uBrightness, uTintStrength, uOpacity, uFeather;
uniform float uShadow, uShadowDistance, uShadowSoftness, uMerge;
uniform vec3 uTint, uRimColor, uShadowColor;

${BACKDROP_GLSL}

struct Hit {
  float d;        // smooth-union distance, px (negative inside)
  vec2 center;    // centre of the nearest shape
  float halfMin;  // half of the nearest shape's smaller side
  float frost;    // px
  float bevel;    // px override, <= 0 = derive from zone
  float isText;
};

float sdRoundBox(vec2 p, vec2 b, float r) {
  r = min(r, min(b.x, b.y));
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float smin(float a, float b, float k) {
  if (k <= 0.0) return min(a, b);
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

Hit scene(vec2 p) {
  Hit hit = Hit(1e5, p, 1.0, uFrost, -1.0, 0.0);
  float nearest = 1e5;
  float k = uMerge * uDpr;
  for (int i = 0; i < MAX_SHAPES; i++) {
    if (i >= uCount) break;
    vec4 a = uShapeA[i];
    vec4 b = uShapeB[i];
    vec2 q = p - a.xy;
    float c = cos(b.y), s = sin(b.y);
    q = vec2(c * q.x + s * q.y, -s * q.x + c * q.y);
    float di = sdRoundBox(q, a.zw, b.x);
    if (di < nearest) {
      nearest = di;
      hit.center = a.xy;
      hit.halfMin = min(a.z, a.w);
      hit.frost = b.z < 0.0 ? uFrost : b.z;
      hit.bevel = b.w;
      hit.isText = 0.0;
    }
    hit.d = smin(hit.d, di, k);
  }
  if (uHasText == 1) {
    // Blurred coverage approximates a distance field: 0.5 at the edge, slope ~1/(2.5 * blur).
    float coverage = texture(uTextMask, vec2(p.x / uRes.x, 1.0 - p.y / uRes.y)).r;
    float dt = (0.5 - coverage) * 2.5 * uTextBlur;
    if (dt < nearest) {
      nearest = dt;
      hit.center = p;
      hit.halfMin = uTextBlur * 1.6;
      hit.frost = uFrost;
      hit.bevel = -1.0;
      hit.isText = 1.0;
    }
    hit.d = min(hit.d, dt); // hard union keeps letters crisp instead of melting them together
  }
  return hit;
}

float sceneDist(vec2 p) { return scene(p).d; }

vec3 sampleAt(vec2 px) { return backdrop(px / uRes); }

void main() {
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  Hit hit = scene(px);
  float d = hit.d;

  // Shadow falls away from the light.
  vec2 shadowOffset = -uLight * uShadowDistance * uDpr;
  float shadowDist = sceneDist(px - shadowOffset);
  float soft = max(uShadowSoftness * uDpr, 1.0);
  float shadowA = uShadow * (1.0 - smoothstep(-soft * 0.3, soft, shadowDist));

  float feather = uFeather * uDpr;
  float cover = (1.0 - smoothstep(-feather - 0.75, 0.75, d)) * uOpacity;
  vec3 bg = uDrawBackdrop == 1 ? sampleAt(px) : vec3(0.0);
  vec3 shaded = mix(bg, uShadowColor, shadowA);
  if (cover <= 0.0) {
    outColor = uDrawBackdrop == 1 ? vec4(shaded, 1.0) : vec4(uShadowColor * shadowA, shadowA);
    return;
  }

  vec2 grad = vec2(sceneDist(px + vec2(1.0, 0.0)) - d, sceneDist(px + vec2(0.0, 1.0)) - d);
  vec2 outward = length(grad) > 1e-5 ? normalize(grad) : vec2(0.0);
  float inside = max(-d, 0.0);

  // Refraction zone: fixed bevel, or relative to shape size (300% = ball lens).
  float bevel = hit.bevel > 0.0 ? hit.bevel
    : (uZone > 0.0 ? hit.halfMin * uZone / 300.0 * 3.0 * 0.5 : uBevel * uDpr);
  bevel = max(bevel, 1.0);
  float x = clamp(inside / bevel, 0.0, 1.0);
  float dome = sqrt(max(1.0 - (1.0 - x) * (1.0 - x), 0.0));
  float tilt = 1.0 - dome;

  // Direction: toward the shape centre (0) or along the edge normal (100). Text always uses the normal.
  vec2 toCenter = hit.center - px;
  toCenter = length(toCenter) > 1e-3 ? normalize(toCenter) : -outward;
  float mixN = hit.isText > 0.5 ? 1.0 : clamp(uNormalMix / 100.0, 0.0, 1.0);
  vec2 dir = normalize(mix(toCenter, -outward, mixN) + 1e-5);
  float iorGain = (uIor - 1.0) / 0.5;
  vec2 offset = dir * tilt * uRefraction * iorGain * uDpr;
  // Ball lens (zone 150..300): the whole shape maps the backdrop through its centre,
  // so the image flips and magnifies, and dispersion spreads into a rainbow band inside.
  float lens = hit.isText > 0.5 ? 0.0 : clamp((uZone - 150.0) / 150.0, 0.0, 1.0);
  vec2 lensOffset = (hit.center - px) * lens * 1.6 * clamp(iorGain, 0.5, 2.0);

  // Edge band for the light and edge blur.
  float edgeW = max(uEdgeWidth * uDpr, 0.5);
  float band = pow(clamp(1.0 - inside / (edgeW * (1.0 + 2.0 * uSoftness)), 0.0, 1.0), mix(5.0, 1.2, clamp(uSoftness * 0.5, 0.0, 1.0)));

  float frost = (hit.frost + uEdgeBlur * band) * uDpr;
  int frostTaps = frost > 0.5 ? 12 : 1;
  int aaTaps = int(clamp(uQuality, 1.0, 4.0));
  aaTaps = aaTaps * aaTaps;
  int taps = max(frostTaps, aaTaps == 1 ? 1 : aaTaps);
  float jitterR = frost > 0.5 ? frost : (taps > 1 ? 0.7 : 0.0);
  vec3 col = vec3(0.0);
  for (int i = 0; i < 16; i++) {
    if (i >= taps) break;
    float fi = float(i);
    vec2 j = taps == 1 ? vec2(0.0)
      : vec2(cos(fi * 2.39996), sin(fi * 2.39996)) * sqrt((fi + 0.5) / float(taps)) * jitterR;
    // Edge refraction splits strongly; the lens part splits gently into a rainbow band.
    col.r += sampleAt(px + offset * (1.0 - uDispersion * 0.5) + lensOffset * (1.0 - uDispersion * 0.06) + j).r;
    col.g += sampleAt(px + offset + lensOffset + j).g;
    col.b += sampleAt(px + offset * (1.0 + uDispersion * 0.5) + lensOffset * (1.0 + uDispersion * 0.06) + j).b;
  }
  col /= float(taps);
  col = mix(col, uTint, uTintStrength) * uBrightness;
  col += vec3(0.012) * min(hit.frost, 24.0);

  // Edge light: main light with wrap, back light on the far side, fine rim all around.
  float facing = dot(outward, uLight);
  float wrap = clamp(uWrap, 0.0, 1.0);
  float mainDir = pow(clamp((facing + wrap) / (1.0 + wrap), 0.0, 1.0), 2.0);
  float backDir = pow(clamp((-facing + wrap) / (1.0 + wrap), 0.0, 1.0), 2.0);
  vec3 light = uRimColor * band * (mainDir * uRim + backDir * uRim * uBackLight);
  float rimLine = 1.0 - smoothstep(0.0, max(uRimWidth * uDpr, 0.5), inside);
  light += uRimColor * rimLine * uRimLight;

  // Glint: soft hotspot inside the shape on the light side.
  if (uGlint > 0.0 && hit.isText < 0.5) {
    vec2 spot = hit.center + uLight * hit.halfMin * 0.55;
    float size = max(hit.halfMin * uGlintSize / 100.0 * 0.35, 1.0);
    float g = exp(-dot(px - spot, px - spot) / (size * size));
    light += vec3(1.0) * g * uGlint * 0.8;
  }
  col += light;
  col *= 1.0 - 0.12 * tilt * max(-facing, 0.0);

  if (uDrawBackdrop == 1) {
    outColor = vec4(mix(shaded, col, cover), 1.0);
  } else {
    float alpha = cover + shadowA * (1.0 - cover);
    outColor = vec4(col * cover + uShadowColor * shadowA * (1.0 - cover), alpha);
  }
}
`;
