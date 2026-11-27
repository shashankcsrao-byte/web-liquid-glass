// LiquidGlass3D: a ray-traced glass body (disc, pill, sphere, drop, lens) with
// spring tilt, drag-to-spin with inertia, click wobble and shape morphing.
//
//   const lens = LiquidGlass3D.mount(el, { shape: 'disc', mode: 'calm', backdrop: 'neon' });
//   lens.setShape('sphere'); lens.setMode('rainbow'); lens.kick();

import {
  getWebGL2, createProgram, createFullscreenQuad, syncCanvasSize, createVisibilityGate,
  createCanvasLayer, prefersReducedMotion, damp,
} from './gl-core.js';
import { createBackdrop } from './backdrop.js';
import { GLASS3D_FS } from './glass3d-shader.js';
import { createBody, stepBody, retargetBody, kickBody, bodyValues } from './physics.js';

export const SHAPES_3D = Object.freeze(['disc', 'pill', 'sphere', 'drop', 'lens']);

export const MODES_3D = Object.freeze({
  calm: Object.freeze({ liquid: 0, dispersion: 0.025, iris: 0 }),
  liquid: Object.freeze({ liquid: 1, dispersion: 0.035, iris: 0.1 }),
  rainbow: Object.freeze({ liquid: 0.1, dispersion: 0.12, iris: 1 }),
});

// Resting orientation per shape: [pitch, roll] in radians.
const BASE_POSE = Object.freeze([[0.95, -0.5], [0.3, -0.42], [0, 0], [0.15, 0], [0.95, -0.5]]);

const MAX_PIXEL_RATIO = 1.25;
const MAX_FRAME_DT = 1 / 30;
const MORPH_RESPONSE = 5;
const MODE_RESPONSE = 4;
const TILT_RANGE = Object.freeze({ yaw: 0.6, pitch: 0.45 });
const SPIN_PER_PX = 0.01;
const SPIN_FRICTION = 2.2;
const CLICK_MAX_PX = 5;
const FLING_HOLD_MS = 80;
const WOBBLE_LIMIT = 0.35;
const WOBBLE_SPRING = Object.freeze({ stiffness: 140, damping: 5 });
const TILT_SPRING = Object.freeze({ stiffness: 60, damping: 11 });

function oneHot(index) {
  return SHAPES_3D.map((_, i) => (i === index ? 1 : 0));
}

function shapeIndex(name) {
  const index = SHAPES_3D.indexOf(name);
  if (index < 0) throw new RangeError(`[liquid-glass-3d] shape must be one of ${SHAPES_3D.join(', ')}`);
  return index;
}

function modeParams(name) {
  const mode = MODES_3D[name];
  if (!mode) throw new RangeError(`[liquid-glass-3d] mode must be one of ${Object.keys(MODES_3D).join(', ')}`);
  return mode;
}

function multiply3(a, b) {
  const out = new Array(9).fill(0);
  for (let r = 0; r < 3; r += 1) {
    for (let c = 0; c < 3; c += 1) {
      for (let k = 0; k < 3; k += 1) out[r * 3 + c] += a[r * 3 + k] * b[k * 3 + c];
    }
  }
  return out;
}

/** Row-major object rotation Rz(roll) * Ry(yaw) * Rx(pitch). */
function rotationMatrix(pitch, yaw, roll) {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(pitch), Math.sin(pitch), Math.cos(yaw), Math.sin(yaw), Math.cos(roll), Math.sin(roll)];
  const rx = [1, 0, 0, 0, cx, -sx, 0, sx, cx];
  const ry = [cy, 0, sy, 0, 1, 0, -sy, 0, cy];
  const rz = [cz, -sz, 0, sz, cz, 0, 0, 0, 1];
  return multiply3(rz, multiply3(ry, rx));
}

export class LiquidGlass3D {
  static mount(container, options = {}) {
    return new LiquidGlass3D(container, options);
  }

  constructor(container, options = {}) {
    this.container = container;
    this.canvas = createCanvasLayer(container, 0);
    this.gl = getWebGL2(this.canvas, { alpha: false });
    this.program = createProgram(this.gl, GLASS3D_FS);
    this.quad = createFullscreenQuad(this.gl);
    this.backdrop = createBackdrop(this.gl);
    this.backdrop.set(options.backdrop ?? 'neon');

    const index = shapeIndex(options.shape ?? 'disc');
    this.weights = oneHot(index);
    this.targetWeights = this.weights;
    this.mode = modeParams(options.mode ?? 'calm');
    this.targetMode = this.mode;
    this.ior = options.ior ?? 1.48;
    this.scale = options.scale ?? 0.66;
    this.absorb = options.absorb ?? [0.12, 0.05, 0.02];
    this.renderScale = options.renderScale ?? 1;
    this.idle = options.idle ?? !prefersReducedMotion();
    this.body = createBody({ yaw: 0, pitch: 0, wobble: 0 }, TILT_SPRING);
    this.body = retargetBody(this.body, { wobble: 0 }, WOBBLE_SPRING);
    this.spin = 0;
    this.spinVelocity = 0;
    this.time = 0;
    this.lastFrame = performance.now();
    this.running = true;

    // The GPU driver may compile the shader lazily on first draw (seconds on some Macs).
    // Keep the canvas invisible until a fence says the first frame finished, then fade in.
    if (options.fadeIn !== false) {
      this.canvas.style.opacity = '0';
      this.canvas.style.transition = 'opacity 400ms ease';
    }
    this.firstFrameFence = null;
    this.ready = new Promise((resolve) => { this.resolveReady = resolve; });

    this.visibility = createVisibilityGate(container);
    if (options.interactive !== false) this.detachPointer = this.attachPointer();
    this.frame = this.frame.bind(this);
    this.rafId = requestAnimationFrame(this.frame);
  }

  // ---------- public API ----------

  setShape(name) {
    this.targetWeights = oneHot(shapeIndex(name));
    this.kick(0.6);
  }

  setMode(name) {
    this.targetMode = modeParams(name);
  }

  setBackdrop(source) {
    return this.backdrop.set(source);
  }

  /** Jelly impulse. strength 1 = a firm tap. */
  kick(strength = 1) {
    this.body = kickBody(this.body, { wobble: 4 * strength });
  }

  pause() { this.idle = false; }
  play() { this.idle = true; }

  destroy() {
    this.running = false;
    cancelAnimationFrame(this.rafId);
    this.detachPointer?.();
    this.visibility.dispose();
    this.quad.dispose();
    this.backdrop.dispose();
    this.gl.deleteProgram(this.program.program);
    this.canvas.remove();
  }

  // ---------- internals ----------

  attachPointer() {
    const el = this.container;
    let drag = null;
    const normalized = (event) => {
      const rect = el.getBoundingClientRect();
      return [((event.clientX - rect.left) / rect.width) * 2 - 1, ((event.clientY - rect.top) / rect.height) * 2 - 1];
    };
    const onMove = (event) => {
      const [nx, ny] = normalized(event);
      this.body = retargetBody(this.body, { yaw: nx * TILT_RANGE.yaw, pitch: ny * TILT_RANGE.pitch });
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x;
      const now = performance.now();
      this.spin += dx * SPIN_PER_PX;
      this.spinVelocity = (dx * SPIN_PER_PX) / Math.max((now - drag.t) / 1000, 1 / 240);
      drag = { ...drag, x: event.clientX, t: now, travelled: drag.travelled + Math.abs(dx) };
    };
    const onDown = (event) => {
      if (event.button !== 0 || drag) return;
      el.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, x: event.clientX, t: performance.now(), travelled: 0 };
      this.spinVelocity = 0;
    };
    const onUp = (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      if (drag.travelled < CLICK_MAX_PX) this.kick(1);
      // Held still before release: no fling.
      if (performance.now() - drag.t > FLING_HOLD_MS) this.spinVelocity = 0;
      drag = null;
    };
    const onLeave = () => {
      if (!drag) this.body = retargetBody(this.body, { yaw: 0, pitch: 0 });
    };
    el.style.touchAction = 'none';
    const listeners = [['pointermove', onMove], ['pointerdown', onDown], ['pointerup', onUp], ['pointercancel', onUp], ['pointerleave', onLeave]];
    listeners.forEach(([type, fn]) => el.addEventListener(type, fn));
    return () => listeners.forEach(([type, fn]) => el.removeEventListener(type, fn));
  }

  step(dt) {
    if (this.idle) this.time += dt;
    this.weights = this.weights.map((w, i) => damp(w, this.targetWeights[i], MORPH_RESPONSE, dt));
    this.mode = Object.freeze(Object.fromEntries(
      Object.entries(this.mode).map(([key, value]) => [key, damp(value, this.targetMode[key], MODE_RESPONSE, dt)]),
    ));
    this.body = stepBody(this.body, dt);
    this.spin += this.spinVelocity * dt;
    this.spinVelocity *= Math.exp(-SPIN_FRICTION * dt);
  }

  orientation() {
    const v = bodyValues(this.body);
    const t = this.time;
    const total = this.weights.reduce((sum, w) => sum + w, 0) || 1;
    const [basePitch, baseRoll] = BASE_POSE.reduce(
      ([p, r], [bp, br], i) => [p + (bp * this.weights[i]) / total, r + (br * this.weights[i]) / total], [0, 0],
    );
    const pitch = basePitch + 0.15 * Math.sin(t * 0.3) + v.pitch;
    const yaw = 0.35 * Math.sin(t * 0.37) + v.yaw + this.spin;
    return rotationMatrix(pitch, yaw, baseRoll + 0.08 * Math.sin(t * 0.23));
  }

  frame(now) {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.frame);
    const dt = Math.min((now - this.lastFrame) / 1000, MAX_FRAME_DT);
    this.lastFrame = now;
    if (!this.visibility.isVisible()) return;
    this.step(dt);
    this.render();
  }

  render() {
    const { gl, program, canvas } = this;
    syncCanvasSize(canvas, MAX_PIXEL_RATIO, this.renderScale);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.useProgram(program.program);
    const loc = program.loc;
    const wobble = Math.max(-WOBBLE_LIMIT, Math.min(WOBBLE_LIMIT, bodyValues(this.body).wobble));
    gl.uniform2f(loc('uRes'), canvas.width, canvas.height);
    gl.uniform1f(loc('uTime'), this.time);
    // Row-major array read as column-major by GLSL = transpose = inverse rotation (world -> object).
    gl.uniformMatrix3fv(loc('uRot'), false, new Float32Array(this.orientation()));
    gl.uniform1fv(loc('uW'), new Float32Array(this.weights));
    gl.uniform1f(loc('uLiquid'), this.mode.liquid);
    gl.uniform1f(loc('uWobble'), wobble);
    gl.uniform1f(loc('uDisp'), this.mode.dispersion);
    gl.uniform1f(loc('uIris'), this.mode.iris);
    gl.uniform1f(loc('uIor'), this.ior);
    gl.uniform1f(loc('uScale'), this.scale);
    gl.uniform3fv(loc('uAbsorb'), this.absorb);
    this.backdrop.update();
    this.backdrop.bind(program, 0, canvas.width / canvas.height);
    this.quad.draw();
    this.checkFirstFrame();
  }

  checkFirstFrame() {
    const { gl } = this;
    if (!this.resolveReady) return;
    if (!this.firstFrameFence) {
      this.firstFrameFence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      return;
    }
    if (gl.getSyncParameter(this.firstFrameFence, gl.SYNC_STATUS) !== gl.SIGNALED) return;
    gl.deleteSync(this.firstFrameFence);
    this.firstFrameFence = null;
    this.canvas.style.opacity = '1';
    this.resolveReady();
    this.resolveReady = null;
  }
}
