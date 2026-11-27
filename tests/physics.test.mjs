import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSpring, stepSpring, isSpringSettled, createBody, stepBody, retargetBody, kickBody, snapBody,
  bodyValues, velocityStretch,
} from '../lib/physics.js';
import { resolveParams, lerpParams, PRESETS } from '../lib/presets.js';

const settle = (spring, seconds = 3, dt = 1 / 60) => {
  let s = spring;
  for (let t = 0; t < seconds; t += dt) s = stepSpring(s, dt);
  return s;
};

test('spring settles on its target', () => {
  const s = settle({ ...createSpring(0), target: 100 });
  assert.ok(isSpringSettled(s, 0.01), `value ${s.value}`);
});

test('under-damped spring overshoots (jelly)', () => {
  let s = { ...createSpring(0, { stiffness: 260, damping: 9 }), target: 1 };
  let peak = 0;
  for (let i = 0; i < 120; i += 1) {
    s = stepSpring(s, 1 / 60);
    peak = Math.max(peak, s.value);
  }
  assert.ok(peak > 1.1, `peak ${peak}`);
});

test('stepSpring does not mutate input', () => {
  const s = { ...createSpring(0), target: 1 };
  const next = stepSpring(s, 1 / 60);
  assert.equal(s.value, 0);
  assert.notEqual(next.value, 0);
});

test('stiff spring stays stable with large dt', () => {
  const s = settle({ ...createSpring(0, { stiffness: 900, damping: 48 }), target: 10 }, 2, 1 / 20);
  assert.ok(Math.abs(s.value - 10) < 0.01);
});

test('createSpring rejects non-finite values', () => {
  assert.throws(() => createSpring(NaN), TypeError);
});

test('body retarget touches only listed keys and applies config', () => {
  const body = retargetBody(createBody({ a: 0, b: 0 }), { a: 5 }, { stiffness: 50 });
  assert.equal(body.a.target, 5);
  assert.equal(body.a.stiffness, 50);
  assert.equal(body.b.target, 0);
});

test('kick adds velocity, snap jumps value', () => {
  const kicked = kickBody(createBody({ a: 0 }), { a: 3 });
  assert.equal(kicked.a.velocity, 3);
  const snapped = snapBody(kicked, { a: 7 });
  assert.deepEqual(bodyValues(snapped), { a: 7 });
  assert.equal(snapped.a.velocity, 0);
  assert.notDeepEqual(bodyValues(stepBody(kicked, 1 / 60)), { a: 0 });
});

test('velocityStretch elongates along motion and is neutral at rest', () => {
  assert.deepEqual(velocityStretch(0, 0), { x: 1, y: 1 });
  const s = velocityStretch(2000, 0);
  assert.ok(s.x > 1 && s.y < 1);
  const v = velocityStretch(0, -2000);
  assert.ok(v.y > 1 && v.x < 1);
});

test('resolveParams validates names and values', () => {
  assert.equal(resolveParams('prism').dispersion, PRESETS.prism.dispersion);
  assert.equal(resolveParams('clear', { frost: 4 }).frost, 4);
  assert.throws(() => resolveParams('nope'), RangeError);
  assert.throws(() => resolveParams('clear', { frost: 'x' }), TypeError);
  assert.throws(() => resolveParams('clear', { wobble: 1 }), RangeError);
  assert.throws(() => resolveParams('clear', { tint: [1, 1] }), TypeError);
});

test('lerpParams interpolates numbers and colours', () => {
  const a = resolveParams('signature');
  const b = resolveParams('neon');
  const mid = lerpParams(a, b, 0.5);
  assert.equal(mid.rim, (a.rim + b.rim) / 2);
  assert.equal(mid.tint[0], (a.tint[0] + b.tint[0]) / 2);
  lerpParams(a, b, 1).rimColor.forEach((c, i) => assert.ok(Math.abs(c - b.rimColor[i]) < 1e-9));
});
