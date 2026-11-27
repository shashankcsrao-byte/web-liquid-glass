// LiquidGlass: flat glass for buttons, pills, cards and free blobs, with spring physics.
//
//   const glass = LiquidGlass.mount(document.querySelector('.scene'), { preset: 'signature', backdrop: 'ember' });
//   // every [data-glass] element inside .scene is bound automatically
//   const drop = glass.addBlob({ x: 200, y: 160, width: 120, height: 120 });

import {
  getWebGL2, createProgram, createFullscreenQuad, syncCanvasSize, createVisibilityGate,
  createCanvasLayer, prefersReducedMotion,
} from './gl-core.js';
import { createBackdrop } from './backdrop.js';
import { FLAT_FS, MAX_SHAPES } from './flat-shader.js';
import { PRESETS, resolveParams, lerpParams, NUMERIC_KEYS, COLOR_KEYS, uniformName } from './presets.js';
import {
  createBody, stepBody, retargetBody, snapBody, kickBody, bodyValues, velocityStretch,
} from './physics.js';
import { attachElement, attachBlobDragging } from './interactions.js';
import { createTextMask } from './text-mask.js';

const MAX_PIXEL_RATIO = 2;
const MAX_FRAME_DT = 1 / 30;
const PARAM_RESPONSE = 7;
const PILL_RADIUS = 1e4;
const FALLBACK_STYLE_ID = 'liquid-glass-fallback-style';
const LIGHT_RESPONSE = 6;
const ATTRACT_RANGE = 2.2; // x merge radius: drops closer than this lean toward each other
const ATTRACT_STRENGTH = 900; // px/s^2 at contact
const BREATHE_AMOUNT = 0.018;

const ELEMENT_DEFAULTS = Object.freeze({
  shape: 'auto', // 'auto' | 'pill' | 'circle' | 'rect'
  radius: null, // px, rect only; null reads border-radius
  hover: true,
  press: true,
  draggable: false,
  snapBack: true,
  frost: null, // px override for this shape
  padding: 0, // px the glass extends past the element box
  clearBackground: true,
  moveElement: true, // apply the physics transform to the element too
});

const BLOB_DEFAULTS = Object.freeze({
  shape: 'circle', radius: null, hover: false, press: true, draggable: true, snapBack: false, frost: null,
  dome: false, // opt-in: thick sphere-like bevel for round blobs
  attract: false, // opt-in: liquid surface tension toward nearby drops
  breathe: false, // opt-in: slow idle wobble
});

const SHAPES = Object.freeze(['auto', 'pill', 'circle', 'rect', 'text']);

function readDataOptions(element) {
  const { dataset } = element;
  const options = {};
  if (dataset.glass) options.shape = dataset.glass;
  if ('glassDrag' in dataset) options.draggable = dataset.glassDrag !== 'false';
  if ('glassSnap' in dataset) options.snapBack = dataset.glassSnap !== 'false';
  if (dataset.glassFrost) options.frost = Number(dataset.glassFrost);
  if (dataset.glassRadius) options.radius = Number(dataset.glassRadius);
  return options;
}

function validateShape(shape) {
  if (!SHAPES.includes(shape)) throw new RangeError(`[liquid-glass] shape must be one of ${SHAPES.join(', ')}`);
  return shape;
}

function installFallbackStyle() {
  if (document.getElementById(FALLBACK_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = FALLBACK_STYLE_ID;
  style.textContent = `.lg-fallback .lg-bound{backdrop-filter:blur(14px) saturate(1.6);-webkit-backdrop-filter:blur(14px) saturate(1.6);background:rgba(255,255,255,.1)!important;box-shadow:inset 0 1px 0 rgba(255,255,255,.35),0 10px 30px rgba(0,0,0,.35)}`;
  document.head.append(style);
}

function roundBoxDistance(px, py, cx, cy, hw, hh, r) {
  const radius = Math.min(r, hw, hh);
  const qx = Math.abs(px - cx) - hw + radius;
  const qy = Math.abs(py - cy) - hh + radius;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

export class LiquidGlass {
  static mount(container, options = {}) {
    return new LiquidGlass(container, options);
  }

  constructor(container, options = {}) {
    this.container = container;
    this.canvas = createCanvasLayer(container, -1);
    this.params = resolveParams(options.preset ?? 'signature', options.params);
    this.targetParams = this.params;
    this.drawBackdrop = options.drawBackdrop !== false;
    this.followPointer = options.followPointer === true; // opt-in
    this.pointer = null;
    this.light = null;
    this.textElements = new Set();
    this.animateBackdrop = options.animateBackdrop ?? !prefersReducedMotion();
    this.shapes = new Map();
    this.detachers = new Map();
    this.applied = new Map();
    this.nextId = 1;
    this.time = 0;
    this.lastFrame = performance.now();
    this.running = true;
    this.gl = null;

    try {
      this.initGL();
    } catch (error) {
      console.warn('[liquid-glass] WebGL2 unavailable, using CSS backdrop-filter fallback.', error);
      installFallbackStyle();
      container.classList.add('lg-fallback');
      this.canvas.remove();
    }
    if (this.gl) this.backdrop.set(options.backdrop ?? 'ember');

    this.visibility = createVisibilityGate(container);
    this.detachBlobs = attachBlobDragging(container, {
      hitTest: (x, y) => this.hitTestBlob(x, y),
      controlsFor: (id) => this.controlsFor(id),
      isBoundTarget: (target) => target instanceof Element && target.closest('.lg-bound') !== null,
      getOrigin: () => this.originRect(),
    });
    if (options.autoBind !== false) {
      try {
        container.querySelectorAll('[data-glass]').forEach((el) => this.bind(el));
      } catch (error) {
        this.destroy();
        throw error;
      }
    }
    this.onPointer = (event) => {
      const rect = this.originRect();
      this.pointer = event.type === 'pointerleave' ? null : { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    container.addEventListener('pointermove', this.onPointer);
    container.addEventListener('pointerleave', this.onPointer);
    this.frame = this.frame.bind(this);
    this.rafId = requestAnimationFrame(this.frame);
  }

  initGL() {
    // Assign this.gl last so a failed compile leaves the engine in clean fallback mode.
    const gl = getWebGL2(this.canvas);
    this.program = createProgram(gl, FLAT_FS);
    this.quad = createFullscreenQuad(gl);
    this.backdrop = createBackdrop(gl);
    this.textMask = createTextMask(gl);
    this.shapeA = new Float32Array(MAX_SHAPES * 4);
    this.shapeB = new Float32Array(MAX_SHAPES * 4);
    this.gl = gl;
  }

  /** Origin of the canvas (the container's padding box), used for all shape coordinates. */
  originRect() {
    return (this.canvas.isConnected ? this.canvas : this.container).getBoundingClientRect();
  }

  // ---------- public API ----------

  /** Turn a DOM element into glass. Returns a handle. */
  bind(element, options = {}) {
    if (!(element instanceof HTMLElement)) throw new TypeError('[liquid-glass] bind() needs an HTMLElement');
    if (!this.container.contains(element)) throw new Error('[liquid-glass] bound element must be inside the container');
    const merged = { ...ELEMENT_DEFAULTS, ...readDataOptions(element), ...options };
    validateShape(merged.shape);
    if (merged.shape === 'text') return this.bindText(element);
    this.ensureCapacity();
    const id = this.nextId++;
    const saved = Object.freeze({
      background: element.style.background,
      touchAction: element.style.touchAction,
      transform: element.style.transform,
    });
    element.classList.add('lg-bound');
    if (merged.clearBackground) element.style.background = 'transparent';
    if (merged.draggable) element.style.touchAction = 'none';
    const radius = merged.radius ?? (parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0);
    this.shapes.set(id, Object.freeze({
      id, element, saved, options: Object.freeze(merged), radius,
      body: createBody({ dx: 0, dy: 0, sx: 1, sy: 1 }),
    }));
    this.applied.set(id, { dx: 0, dy: 0, sx: 1, sy: 1 });
    this.detachers.set(id, attachElement(element, this.controlsFor(id)));
    return this.handle(id);
  }

  /** Glass text: the element's own glyphs become glass. Text stays in the DOM for a11y. */
  bindText(element) {
    if (!this.gl) return Object.freeze({ remove() {} });
    const savedColor = element.style.color;
    element.style.color = 'transparent';
    this.textElements.add(element);
    this.textMask.add(element);
    return Object.freeze({
      remove: () => {
        element.style.color = savedColor;
        this.textElements.delete(element);
        this.textMask.remove(element);
      },
    });
  }

  /** Add a free glass shape. x, y = centre in container CSS px. Returns a handle. */
  addBlob({ x, y, width = 120, height = width, ...options } = {}) {
    if (![x, y, width, height].every(Number.isFinite)) {
      throw new TypeError('[liquid-glass] addBlob needs finite x, y, width, height');
    }
    const merged = { ...BLOB_DEFAULTS, ...options };
    validateShape(merged.shape);
    this.ensureCapacity();
    // Touch drags on blobs need the browser to stop claiming the gesture for scrolling.
    if (merged.draggable) this.container.style.touchAction = 'none';
    const id = this.nextId++;
    this.shapes.set(id, Object.freeze({
      id, element: null, options: Object.freeze(merged), radius: merged.radius ?? 24, seed: Math.random() * 100,
      body: createBody({
        x, y, w: width, h: height, dx: 0, dy: 0, sx: 1, sy: 1,
        rad: merged.shape === 'rect' ? (merged.radius ?? 24) : Math.min(width, height) / 2,
      }),
    }));
    return this.handle(id);
  }

  /** Handles for every shape (bound elements and blobs), in creation order. */
  handles() {
    return [...this.shapes.keys()].map((id) => this.handle(id));
  }

  setPreset(name, overrides = {}) {
    if (!PRESETS[name]) throw new RangeError(`[liquid-glass] unknown preset "${name}"`);
    this.targetParams = resolveParams(name, overrides);
  }

  /** Animate to new parameter values (see presets.js for the list). */
  set(params) {
    const current = Object.fromEntries(Object.entries(this.targetParams));
    this.targetParams = Object.freeze({ ...current, ...resolveOverrides(params) });
  }

  setBackdrop(source) {
    return this.gl ? this.backdrop.set(source) : Promise.resolve();
  }

  pause() { this.animateBackdrop = false; }
  play() { this.animateBackdrop = true; }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.detachers.forEach((detach) => detach());
    this.detachBlobs();
    this.visibility.dispose();
    this.shapes.forEach((shape) => this.releaseElement(shape));
    this.textElements.forEach((el) => { el.style.color = ''; });
    this.textElements.clear();
    this.container.removeEventListener('pointermove', this.onPointer);
    this.container.removeEventListener('pointerleave', this.onPointer);
    this.shapes.clear();
    this.detachers.clear();
    this.applied.clear();
    this.container.style.cursor = '';
    if (this.gl) {
      this.quad.dispose();
      this.backdrop.dispose();
      this.textMask.dispose();
      this.gl.deleteProgram(this.program.program);
    }
    this.canvas.remove();
    this.container.classList.remove('lg-fallback');
  }

  // ---------- internals ----------

  /** Restore a bound element's own styles. */
  releaseElement(shape) {
    if (!shape.element) return;
    shape.element.classList.remove('lg-bound');
    shape.element.style.background = shape.saved.background;
    shape.element.style.touchAction = shape.saved.touchAction;
    shape.element.style.transform = shape.saved.transform;
  }

  ensureCapacity() {
    if (this.shapes.size >= MAX_SHAPES) {
      throw new RangeError(`[liquid-glass] at most ${MAX_SHAPES} glass shapes per mount; mount another container for more`);
    }
  }

  updateShape(id, fn) {
    const shape = this.shapes.get(id);
    if (shape) this.shapes.set(id, Object.freeze({ ...shape, body: fn(shape.body) }));
  }

  controlsFor(id) {
    const shape = this.shapes.get(id);
    if (!shape) return null;
    return {
      options: shape.options,
      retarget: (targets, config) => this.updateShape(id, (body) => retargetBody(body, targets, config)),
      offset: () => {
        const values = bodyValues(this.shapes.get(id).body);
        return { dx: values.dx, dy: values.dy };
      },
    };
  }

  handle(id) {
    const exists = () => this.shapes.has(id);
    return Object.freeze({
      id,
      /** Spring to a new centre (blobs) or offset (elements). */
      moveTo: (x, y, config) => {
        const shape = this.shapes.get(id);
        if (!shape) return;
        const targets = shape.element ? { dx: x, dy: y } : { x, y };
        this.updateShape(id, (body) => retargetBody(body, targets, config));
      },
      resize: (width, height, config) => this.updateShape(id, (body) => retargetBody(body, { w: width, h: height }, config)),
      /** Blob shape morph: springs size and corner radius, e.g. morph({ shape: 'pill', width: 220, height: 64 }). */
      morph: ({ shape = 'circle', width, height, radius = 24 } = {}, config) => {
        const current = this.shapes.get(id);
        if (!current || current.element) return;
        validateShape(shape);
        const v = bodyValues(current.body);
        const w = width ?? v.w;
        const h = shape === 'circle' ? w : (height ?? v.h);
        const rad = shape === 'rect' ? radius : Math.min(w, h) / 2;
        this.shapes.set(id, Object.freeze({ ...current, options: Object.freeze({ ...current.options, shape }) }));
        this.updateShape(id, (body) => retargetBody(body, { w, h, rad }, config ?? { stiffness: 140, damping: 13 }));
      },
      /** Physical impulse in px/s, e.g. kick({ sx: 4, sy: -4 }) for a jelly wobble. */
      kick: (velocities) => this.updateShape(id, (body) => kickBody(body, velocities)),
      snap: (values) => this.updateShape(id, (body) => snapBody(body, values)),
      remove: () => {
        if (!exists()) return;
        this.detachers.get(id)?.();
        this.detachers.delete(id);
        this.releaseElement(this.shapes.get(id));
        this.shapes.delete(id);
        this.applied.delete(id);
      },
    });
  }

  geometry(shape, containerRect) {
    const v = bodyValues(shape.body);
    const velocity = { x: shape.body.dx.velocity + (shape.body.x?.velocity ?? 0), y: shape.body.dy.velocity + (shape.body.y?.velocity ?? 0) };
    const stretch = velocityStretch(velocity.x, velocity.y);
    let cx;
    let cy;
    let w;
    let h;
    if (shape.element) {
      const applied = this.applied.get(shape.id);
      const rect = shape.element.getBoundingClientRect();
      cx = rect.left + rect.width / 2 - containerRect.left - applied.dx;
      cy = rect.top + rect.height / 2 - containerRect.top - applied.dy;
      w = shape.element.offsetWidth + shape.options.padding * 2;
      h = shape.element.offsetHeight + shape.options.padding * 2;
    } else {
      ({ x: cx, y: cy, w, h } = v);
    }
    const sx = v.sx * stretch.x;
    const sy = v.sy * stretch.y;
    const kind = shape.options.shape === 'auto'
      ? (shape.radius >= Math.min(w, h) / 2 - 0.5 ? 'pill' : 'rect')
      : shape.options.shape;
    const isBlob = !shape.element;
    const baseW = kind === 'circle' && !isBlob ? Math.min(w, h) : w;
    const baseH = kind === 'circle' && !isBlob ? Math.min(w, h) : h;
    let radius = kind === 'rect' ? shape.radius : PILL_RADIUS;
    let breathe = { x: 1, y: 1 };
    if (isBlob) {
      radius = v.rad;
      if (shape.options.breathe) {
        const phase = this.time * 1.4 + shape.seed;
        breathe = { x: 1 + BREATHE_AMOUNT * Math.sin(phase), y: 1 - BREATHE_AMOUNT * Math.sin(phase) };
      }
    }
    const hw = (baseW / 2) * sx * breathe.x;
    const hh = (baseH / 2) * sy * breathe.y;
    // Round blobs get a full dome bevel: they read as thick lenses, not flat discs.
    const bevel = isBlob && shape.options.dome && kind !== 'rect' ? Math.min(hw, hh) * 0.9 : 0;
    return { cx: cx + v.dx, cy: cy + v.dy, hw, hh, radius, bevel, dx: v.dx, dy: v.dy, sx, sy };
  }

  hitTestBlob(x, y) {
    const containerRect = this.originRect();
    for (const shape of [...this.shapes.values()].reverse()) {
      if (shape.element || !shape.options.draggable) continue;
      const g = this.geometry(shape, containerRect);
      if (roundBoxDistance(x, y, g.cx, g.cy, g.hw, g.hh, g.radius) < 0) return shape.id;
    }
    return null;
  }

  applyElementTransform(shape, g) {
    if (!shape.element || !shape.options.moveElement) return;
    const last = this.applied.get(shape.id);
    const changed = Math.abs(last.dx - g.dx) > 0.01 || Math.abs(last.dy - g.dy) > 0.01
      || Math.abs(last.sx - g.sx) > 1e-4 || Math.abs(last.sy - g.sy) > 1e-4;
    if (!changed) return;
    shape.element.style.transform = `translate(${g.dx.toFixed(2)}px, ${g.dy.toFixed(2)}px) scale(${g.sx.toFixed(4)}, ${g.sy.toFixed(4)})`;
    this.applied.set(shape.id, { dx: g.dx, dy: g.dy, sx: g.sx, sy: g.sy });
  }

  frame(now) {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.frame);
    const dt = Math.min((now - this.lastFrame) / 1000, MAX_FRAME_DT);
    this.lastFrame = now;
    if (!this.visibility.isVisible()) return;
    if (this.animateBackdrop) this.time += dt;

    this.params = lerpParams(this.params, this.targetParams, 1 - Math.exp(-PARAM_RESPONSE * dt));
    this.applyAttraction(dt);
    this.shapes.forEach((shape, id) => this.shapes.set(id, Object.freeze({ ...shape, body: stepBody(shape.body, dt) })));
    this.updateLight(dt);

    const containerRect = this.originRect();
    const geometries = [...this.shapes.values()].map((shape) => {
      const g = this.geometry(shape, containerRect);
      this.applyElementTransform(shape, g);
      return { g, frost: shape.options.frost };
    });
    if (this.gl) this.render(geometries);
  }

  /** Surface tension: nearby free drops pull toward each other, then their springs pull them home. */
  applyAttraction(dt) {
    const blobs = [...this.shapes.values()].filter((s) => !s.element && s.options.attract);
    const range = this.params.merge * ATTRACT_RANGE;
    for (let i = 0; i < blobs.length; i += 1) {
      for (let j = i + 1; j < blobs.length; j += 1) {
        const a = bodyValues(blobs[i].body);
        const b = bodyValues(blobs[j].body);
        const dx = b.x + b.dx - a.x - a.dx;
        const dy = b.y + b.dy - a.y - a.dy;
        const dist = Math.hypot(dx, dy) || 1;
        const gap = dist - (Math.min(a.w, a.h) + Math.min(b.w, b.h)) / 2;
        if (gap > range || gap < -range) continue;
        const pull = ATTRACT_STRENGTH * (1 - Math.abs(gap) / range) * dt;
        const ux = (dx / dist) * pull;
        const uy = (dy / dist) * pull;
        this.updateShape(blobs[i].id, (body) => kickBody(body, { x: ux, y: uy }));
        this.updateShape(blobs[j].id, (body) => kickBody(body, { x: -ux, y: -uy }));
      }
    }
  }

  /** Light direction eases toward the pointer, so rim highlights track the cursor. */
  updateLight(dt) {
    const angle = (this.params.lightAngle * Math.PI) / 180;
    let target = { x: Math.cos(angle), y: -Math.sin(angle) };
    if (this.followPointer && this.pointer) {
      const rect = this.originRect();
      const dx = this.pointer.x - rect.width / 2;
      const dy = this.pointer.y - rect.height / 2;
      const len = Math.hypot(dx, dy);
      if (len > 1) target = { x: dx / len, y: dy / len };
    }
    const current = this.light ?? target;
    const k = 1 - Math.exp(-LIGHT_RESPONSE * dt);
    const x = current.x + (target.x - current.x) * k;
    const y = current.y + (target.y - current.y) * k;
    const len = Math.hypot(x, y) || 1;
    this.light = { x: x / len, y: y / len };
  }

  render(geometries) {
    const { gl, program, canvas, params } = this;
    syncCanvasSize(canvas, MAX_PIXEL_RATIO);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program.program);
    const dpr = canvas.width / Math.max(1, canvas.clientWidth);

    geometries.forEach(({ g, frost }, i) => {
      this.shapeA.set([g.cx * dpr, g.cy * dpr, g.hw * dpr, g.hh * dpr], i * 4);
      this.shapeB.set([g.radius * dpr, 0, frost ?? -1, g.bevel * dpr], i * 4);
    });
    const loc = program.loc;
    gl.uniform2f(loc('uRes'), canvas.width, canvas.height);
    gl.uniform1f(loc('uDpr'), dpr);
    gl.uniform1f(loc('uTime'), this.time);
    gl.uniform1i(loc('uCount'), geometries.length);
    gl.uniform4fv(loc('uShapeA'), this.shapeA);
    gl.uniform4fv(loc('uShapeB'), this.shapeB);
    NUMERIC_KEYS.forEach((key) => gl.uniform1f(loc(uniformName(key)), params[key]));
    COLOR_KEYS.forEach((key) => gl.uniform3fv(loc(uniformName(key)), params[key]));
    gl.uniform2f(loc('uLight'), this.light.x, this.light.y);
    gl.uniform1i(loc('uDrawBackdrop'), this.drawBackdrop ? 1 : 0);
    this.backdrop.update();
    this.backdrop.bind(program, 0, canvas.width / canvas.height);
    this.textMask.bind(program, 1, this.originRect(), canvas.width, canvas.height, dpr);
    this.quad.draw();
  }
}

function resolveOverrides(params) {
  // Validate by resolving against a preset, then keep only the keys the caller passed.
  const resolved = resolveParams('signature', params);
  return Object.fromEntries(Object.keys(params ?? {}).map((key) => [key, resolved[key]]));
}
