// What the glass refracts: an image, video, canvas, or a built-in procedural scene.
// WebGL cannot read live DOM pixels, so the backdrop must be one of these sources.

import { createTexture } from './gl-core.js';

export const PROCEDURAL_BACKDROPS = Object.freeze({ ember: 1, neon: 2, aurora: 3 });
const TEXTURE_MODE = 0;

// GLSL shared by both engines. Declares backdrop uniforms and `vec3 backdrop(vec2 uv)`,
// uv in 0..1 of the frame, y pointing down.
export const BACKDROP_GLSL = `
uniform sampler2D uBackdrop;
uniform int uBackdropMode;
uniform vec2 uBackdropScale;
uniform float uAspect;
uniform float uTime;

float lgHash(float x) { return fract(sin(x * 91.345) * 47453.5453); }

vec3 lgStripes(vec2 p, float angle, float density, float speed, float widthScale,
               vec3 base0, vec3 base1, vec3 hueA, vec3 hueB, vec3 core) {
  vec2 q = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * p;
  vec3 col = mix(base0, base1, smoothstep(-0.8, 0.8, q.y));
  float s = q.y * density + uTime * speed;
  float c0 = floor(s);
  for (int k = -1; k <= 1; k++) {
    float cell = c0 + float(k);
    float h = lgHash(cell);
    float d = abs(s - cell - 0.5 - (h - 0.5) * 0.4);
    float w = (0.025 + 0.08 * h) * widthScale;
    vec3 hue = mix(hueA, hueB, lgHash(cell + 7.13));
    col += hue * exp(-d * d / (w * w * 8.0)) * 0.85;
    col += core * smoothstep(w * 0.55, 0.0, d) * step(0.4, h) * 0.9;
  }
  return col;
}

vec3 lgAurora(vec2 p) {
  vec3 col = vec3(0.02, 0.02, 0.05);
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    vec2 c = 0.55 * vec2(sin(uTime * 0.13 * (fi + 1.0) + fi * 1.7), cos(uTime * 0.11 * (fi + 1.3) + fi * 2.3));
    vec3 hue = 0.5 + 0.5 * cos(6.2831 * (vec3(0.0, 0.33, 0.67) + fi * 0.21 + 0.55));
    col += hue * exp(-dot(p - c, p - c) * 3.5) * 0.7;
  }
  vec2 g = abs(fract(p * 6.0) - 0.5);
  col += vec3(0.06) * smoothstep(0.03, 0.0, min(g.x, g.y));
  return col;
}

vec3 backdrop(vec2 uv) {
  if (uBackdropMode == 0) {
    vec2 t = (uv - 0.5) * uBackdropScale + 0.5;
    return texture(uBackdrop, vec2(t.x, 1.0 - t.y)).rgb;
  }
  vec2 p = vec2((uv.x - 0.5) * uAspect, 0.5 - uv.y);
  if (uBackdropMode == 1) {
    return lgStripes(p, -0.62, 7.0, 0.12, 1.9, vec3(0.06, 0.012, 0.004), vec3(0.14, 0.035, 0.01),
                     vec3(1.0, 0.36, 0.08), vec3(1.0, 0.55, 0.25), vec3(1.0, 0.86, 0.72)) * (1.0 - 0.25 * length(p));
  }
  if (uBackdropMode == 2) {
    return lgStripes(p, -0.55, 3.0, 0.08, 1.0, vec3(0.004, 0.008, 0.03), vec3(0.0, 0.03, 0.12),
                     vec3(0.05, 0.25, 1.0), vec3(0.3, 0.75, 1.0), vec3(0.75, 0.92, 1.0));
  }
  return lgAurora(p);
}
`;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`[liquid-glass] could not load backdrop image: ${url}`));
    img.src = url;
  });
}

function sourceSize(source) {
  if (source instanceof HTMLVideoElement) return [source.videoWidth, source.videoHeight];
  if (source instanceof HTMLImageElement) return [source.naturalWidth, source.naturalHeight];
  return [source.width, source.height];
}

function isLiveSource(source) {
  return source instanceof HTMLVideoElement || source instanceof HTMLCanvasElement
    || (typeof OffscreenCanvas !== 'undefined' && source instanceof OffscreenCanvas);
}

function isTextureSource(source) {
  return source instanceof HTMLImageElement || isLiveSource(source)
    || (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap);
}

export function createBackdrop(gl) {
  const texture = createTexture(gl);
  let state = Object.freeze({ mode: PROCEDURAL_BACKDROPS.ember, source: null, live: false });

  const fallBack = (error) => {
    console.warn('[liquid-glass] backdrop failed, using "ember" procedural backdrop.', error);
    state = Object.freeze({ mode: PROCEDURAL_BACKDROPS.ember, source: null, live: false });
  };

  const upload = (source) => {
    const [w, h] = sourceSize(source);
    if (!w || !h) return false;
    try {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      return true;
    } catch (error) {
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      fallBack(error); // usually a cross-origin image without CORS headers
      return false;
    }
  };

  const useSource = (source) => {
    state = Object.freeze({ mode: TEXTURE_MODE, source, live: isLiveSource(source) });
    if (!state.live) upload(source);
  };

  let requestToken = 0;

  /** Accepts 'ember' | 'neon' | 'aurora' | image URL | img | video | canvas | ImageBitmap. */
  async function set(source) {
    const token = ++requestToken; // a later set() wins over a slow earlier load
    const isCurrent = () => token === requestToken;
    if (typeof source === 'string' && source in PROCEDURAL_BACKDROPS) {
      state = Object.freeze({ mode: PROCEDURAL_BACKDROPS[source], source: null, live: false });
      return;
    }
    if (!(typeof source === 'string') && !isTextureSource(source)) {
      throw new TypeError('[liquid-glass] backdrop must be a procedural name, URL, img, video, canvas or ImageBitmap');
    }
    try {
      let resolved = typeof source === 'string' ? await loadImage(source) : source;
      if (resolved instanceof HTMLImageElement && !resolved.complete) await resolved.decode();
      // UNPACK_FLIP_Y is ignored for ImageBitmap, so flip it here to match other sources.
      if (typeof ImageBitmap !== 'undefined' && resolved instanceof ImageBitmap) {
        resolved = await createImageBitmap(resolved, { imageOrientation: 'flipY' });
      }
      if (isCurrent()) useSource(resolved);
    } catch (error) {
      if (isCurrent()) fallBack(error);
    }
  }

  function update() {
    if (!state.live || !state.source) return;
    const video = state.source;
    if (video instanceof HTMLVideoElement && video.readyState < 2) return;
    upload(state.source);
  }

  function bind(program, unit, aspect) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(program.loc('uBackdrop'), unit);
    gl.uniform1i(program.loc('uBackdropMode'), state.mode);
    gl.uniform1f(program.loc('uAspect'), aspect);
    let scale = [1, 1];
    if (state.mode === TEXTURE_MODE && state.source) {
      const [w, h] = sourceSize(state.source);
      const imageAspect = w / Math.max(1, h);
      scale = imageAspect > aspect ? [aspect / imageAspect, 1] : [1, imageAspect / aspect];
    }
    gl.uniform2f(program.loc('uBackdropScale'), scale[0], scale[1]);
  }

  return {
    set,
    update,
    bind,
    dispose: () => gl.deleteTexture(texture),
  };
}
