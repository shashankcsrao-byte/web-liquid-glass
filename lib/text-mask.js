// Glass text: draws [data-glass="text"] elements into a blurred mask texture.
// The flat shader reads the blur as an approximate distance field and melts it
// into the other shapes. The mask is redrawn only when layout or fonts change.

import { createTexture } from './gl-core.js';

const MASK_SCALE = 0.5; // mask resolution relative to the GL canvas
const BLUR_CSS_PX = 4;

export function createTextMask(gl) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: false });
  const texture = createTexture(gl);
  let elements = [];
  let lastKey = '';

  const add = (element) => {
    elements = [...elements, element];
    lastKey = '';
  };
  const remove = (element) => {
    elements = elements.filter((el) => el !== element);
    lastKey = '';
  };

  function layoutKey(origin, width, height) {
    return [width, height, ...elements.map((el) => {
      const r = el.getBoundingClientRect();
      return `${el.textContent}|${r.left - origin.left}|${r.top - origin.top}|${r.width}|${r.height}`;
    })].join(';');
  }

  function draw(origin, glWidth, glHeight, dpr) {
    const scale = dpr * MASK_SCALE;
    canvas.width = Math.max(1, Math.round(glWidth * MASK_SCALE));
    canvas.height = Math.max(1, Math.round(glHeight * MASK_SCALE));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.filter = `blur(${BLUR_CSS_PX * scale}px)`;
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'alphabetic';
    for (const el of elements) {
      const style = getComputedStyle(el);
      const range = document.createRange();
      range.selectNodeContents(el);
      // One rect per line box keeps wrapped text in place.
      for (const rect of range.getClientRects()) {
        const text = textForRect(el, rect);
        if (!text) continue;
        ctx.font = `${style.fontStyle} ${style.fontWeight} ${parseFloat(style.fontSize) * scale}px ${style.fontFamily}`;
        if ('letterSpacing' in ctx) ctx.letterSpacing = style.letterSpacing === 'normal' ? '0px' : `${parseFloat(style.letterSpacing) * scale}px`;
        const metrics = ctx.measureText(text);
        const baseline = (rect.top - origin.top) * scale + (rect.height * scale + metrics.fontBoundingBoxAscent - metrics.fontBoundingBoxDescent) / 2;
        ctx.fillText(text, (rect.left - origin.left) * scale, baseline);
      }
    }
    ctx.filter = 'none';
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  /** Bind for drawing. Returns false when there is no text. */
  function bind(program, unit, origin, glWidth, glHeight, dpr) {
    gl.uniform1i(program.loc('uHasText'), elements.length > 0 ? 1 : 0);
    if (elements.length === 0) return false;
    const key = layoutKey(origin, glWidth, glHeight);
    if (key !== lastKey) {
      draw(origin, glWidth, glHeight, dpr);
      lastKey = key;
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(program.loc('uTextMask'), unit);
    gl.uniform1f(program.loc('uTextBlur'), BLUR_CSS_PX * dpr);
    return true;
  }

  // Fonts load late: force a redraw when they do.
  document.fonts?.addEventListener?.('loadingdone', () => { lastKey = ''; });

  return { add, remove, bind, dispose: () => gl.deleteTexture(texture) };
}

/** Text of a single line box: whole text for single-line elements, else the words inside the rect. */
function textForRect(el, rect) {
  const text = el.textContent.trim();
  const lines = document.createRange();
  lines.selectNodeContents(el);
  if (lines.getClientRects().length <= 1) return text;
  const node = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
  if (!node) return text;
  const range = document.createRange();
  let out = '';
  for (let i = 0; i < node.length; i += 1) {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const r = range.getBoundingClientRect();
    if (r.top >= rect.top - 1 && r.bottom <= rect.bottom + 1) out += node.data[i];
  }
  return out.trim();
}
