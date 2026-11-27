// Look presets for flat glass. Pixel values are CSS pixels.
//
// Refraction
//   refraction    px the image shifts at the edge (scaled by ior)
//   ior           1..5 index of refraction (water 1.33, glass 1.5)
//   zone          % width of the refraction zone from the edge inward, relative to the
//                 shape's half-size. ~300 = whole shape refracts like a ball lens.
//                 0 = use the fixed `bevel` px instead.
//   bevel         px rim width when zone is 0
//   normalMix     0..100 direction of distortion: 0 = toward the shape centre, 100 = along the edge normal
//   dispersion    0..1.5 colour split per channel at the edge
//   frost         px blur behind the glass
//   edgeBlur      px extra blur only inside the edge band
//   quality       1..4 samples per pixel (1 realtime, 4 final)
// Light
//   rim           0..3 edge light intensity        rimColor  [r,g,b] edge light colour
//   softness      0..2 0 = sharp fine line, 2 = broad sheen
//   edgeWidth     px width of the light band
//   wrap          0..1 how far the edge light runs around the shape
//   backLight     0..1 light on the edge facing away from the light
//   rimLight      0..1 fine inner rim all around      rimWidth  px
//   glint         0..1 hotspot inside on the light side   glintSize  % of shape size
//   lightAngle    degrees, 135 = top-left, 180 = left, 90 = top
// Body
//   brightness, tint [r,g,b], tintStrength 0..1, opacity 0..1, feather px
//   shadow 0..1 opacity, shadowDistance px (falls away from the light), shadowSoftness px, shadowColor [r,g,b]
//   merge         px smooth-union radius between shapes

const BASE = Object.freeze({
  refraction: 30,
  ior: 1.5,
  zone: 100,
  bevel: 22,
  normalMix: 35,
  dispersion: 0.6,
  frost: 0,
  edgeBlur: 0,
  quality: 1,
  rim: 1.5,
  rimColor: [1, 0.97, 0.92],
  softness: 0.6,
  edgeWidth: 10,
  wrap: 0.35,
  backLight: 0.35,
  rimLight: 0.65,
  rimWidth: 1.2,
  glint: 0.15,
  glintSize: 90,
  lightAngle: 165,
  brightness: 1.12,
  tint: [1, 1, 1],
  tintStrength: 0,
  opacity: 1,
  feather: 0,
  shadow: 0.3,
  shadowDistance: 12,
  shadowSoftness: 26,
  shadowColor: [0, 0, 0],
  merge: 24,
});

export const PRESETS = Object.freeze({
  // Default all-rounder: transparent body, bright rim, side light, visible colour edges.
  signature: Object.freeze({
    ...BASE, refraction: 40, zone: 110, normalMix: 30, dispersion: 0.45, frost: 1.2, rim: 1, softness: 0.3,
    edgeWidth: 4, wrap: 0.3, rimLight: 0.55, rimWidth: 1, glint: 0.1, brightness: 0.96, shadow: 0.35,
  }),
  // Quiet interface glass with a wide, gentle bend and a whisper of blur.
  clear: Object.freeze({
    ...BASE, refraction: 34, zone: 140, normalMix: 10, dispersion: 0.2, frost: 2.5, rim: 0.55, softness: 0.2,
    edgeWidth: 3, rimLight: 0.5, rimWidth: 1, glint: 0, brightness: 1, tintStrength: 0.03, shadow: 0.25, shadowSoftness: 34,
  }),
  // Sandblasted look: heavy blur inside, crisp thin highlight outline.
  frosted: Object.freeze({
    ...BASE, refraction: 10, zone: 40, dispersion: 0.1, frost: 18, rim: 0.9, softness: 0, edgeWidth: 2,
    rimLight: 0.6, rimWidth: 1, glint: 0, brightness: 1.12, tintStrength: 0.06,
  }),
  // Panel glass for text-heavy cards: medium blur with rainbow at the rim.
  frostCard: Object.freeze({
    ...BASE, refraction: 26, zone: 70, normalMix: 60, dispersion: 0.8, frost: 9, rim: 1, softness: 0.2, edgeWidth: 3,
    rimLight: 0.5, rimWidth: 1, glint: 0, brightness: 1.08, tintStrength: 0.08, shadow: 0.45,
  }),
  // Crystal: untouched middle, strong spectral split concentrated at the border.
  prism: Object.freeze({
    ...BASE, refraction: 30, zone: 50, normalMix: 80, dispersion: 1.5, frost: 0, rim: 1.2, softness: 0, edgeWidth: 2,
    rimLight: 0.8, rimWidth: 1, glint: 0, brightness: 1,
  }),
  // Ball lens: the entire shape flips and magnifies what is behind it, plus a highlight dot.
  droplet: Object.freeze({
    ...BASE, refraction: 30, zone: 300, normalMix: 0, dispersion: 1, frost: 0, rim: 0.8, softness: 0.2, edgeWidth: 3,
    rimLight: 0.5, backLight: 0.2, glint: 0.55, glintSize: 45, brightness: 1.05, shadow: 0.28, shadowDistance: 8,
    shadowSoftness: 16, merge: 36,
  }),
  // Smoked glass for bars over bright lines: dark body, hard glowing outline.
  neon: Object.freeze({
    ...BASE, refraction: 55, zone: 90, normalMix: 100, dispersion: 0.5, frost: 0, rim: 1.3, rimColor: [1, 0.9, 0.8],
    softness: 0, edgeWidth: 2, rimLight: 0.9, backLight: 0.6, glint: 0.1, brightness: 0.75,
    tint: [0.04, 0.03, 0.03], tintStrength: 0.2,
  }),
});

export const PRESET_NAMES = Object.freeze(Object.keys(PRESETS));

export const NUMERIC_KEYS = Object.freeze(Object.keys(BASE).filter((key) => typeof BASE[key] === 'number'));
export const COLOR_KEYS = Object.freeze(['tint', 'rimColor', 'shadowColor']);

function validateColor(key, value) {
  if (!Array.isArray(value) || value.length !== 3 || value.some((c) => !Number.isFinite(c))) {
    throw new TypeError(`[liquid-glass] "${key}" must be [r, g, b] with numbers 0..1`);
  }
  return Object.freeze([...value]);
}

/** Merge a preset name with overrides and validate everything. */
export function resolveParams(presetName = 'signature', overrides = {}) {
  const preset = PRESETS[presetName];
  if (!preset) {
    throw new RangeError(`[liquid-glass] unknown preset "${presetName}". Use one of: ${PRESET_NAMES.join(', ')}`);
  }
  const merged = { ...preset };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (NUMERIC_KEYS.includes(key)) {
      if (!Number.isFinite(value)) throw new TypeError(`[liquid-glass] "${key}" must be a finite number`);
      merged[key] = value;
    } else if (COLOR_KEYS.includes(key)) {
      merged[key] = validateColor(key, value);
    } else {
      throw new RangeError(`[liquid-glass] unknown parameter "${key}"`);
    }
  }
  return Object.freeze(merged);
}

/** Return params moved toward target by factor k (0..1). */
export function lerpParams(current, target, k) {
  const next = {};
  for (const key of NUMERIC_KEYS) next[key] = current[key] + (target[key] - current[key]) * k;
  for (const key of COLOR_KEYS) next[key] = current[key].map((c, i) => c + (target[key][i] - c) * k);
  return Object.freeze(next);
}

/** GLSL uniform name for a parameter key: refraction -> uRefraction. */
export const uniformName = (key) => `u${key[0].toUpperCase()}${key.slice(1)}`;
