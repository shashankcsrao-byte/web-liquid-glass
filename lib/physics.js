// Immutable damped-spring physics. Every function returns new objects.

export const SPRING_DEFAULT = Object.freeze({ stiffness: 320, damping: 22, mass: 1 });

const MAX_SUBSTEP = 1 / 240;
const SETTLE_EPSILON = 1e-3;

export function createSpring(value, config = SPRING_DEFAULT) {
  if (!Number.isFinite(value)) throw new TypeError(`createSpring: value must be finite, got ${value}`);
  return Object.freeze({ ...SPRING_DEFAULT, ...config, value, velocity: 0, target: value });
}

/** Semi-implicit Euler with fixed substeps so stiff springs stay stable. */
export function stepSpring(spring, dt) {
  if (!(dt > 0)) return spring;
  const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
  const h = dt / steps;
  let { value, velocity } = spring;
  for (let i = 0; i < steps; i += 1) {
    const force = -spring.stiffness * (value - spring.target) - spring.damping * velocity;
    velocity += (force / spring.mass) * h;
    value += velocity * h;
  }
  return Object.freeze({ ...spring, value, velocity });
}

export function isSpringSettled(spring, epsilon = SETTLE_EPSILON) {
  return Math.abs(spring.value - spring.target) < epsilon && Math.abs(spring.velocity) < epsilon;
}

/** A body is a frozen map of named springs. */
export function createBody(values, config = SPRING_DEFAULT) {
  return Object.freeze(
    Object.fromEntries(Object.entries(values).map(([key, value]) => [key, createSpring(value, config)])),
  );
}

function mapBody(body, fn) {
  return Object.freeze(Object.fromEntries(Object.entries(body).map(([key, spring]) => [key, fn(key, spring)])));
}

export function stepBody(body, dt) {
  return mapBody(body, (_, spring) => stepSpring(spring, dt));
}

/** Move targets (and optionally swap spring config) for the listed keys only. */
export function retargetBody(body, targets, config = null) {
  return mapBody(body, (key, spring) =>
    key in targets ? Object.freeze({ ...spring, ...(config ?? {}), target: targets[key] }) : spring,
  );
}

/** Jump keys to a value with no animation. */
export function snapBody(body, values) {
  return mapBody(body, (key, spring) =>
    key in values ? Object.freeze({ ...spring, value: values[key], target: values[key], velocity: 0 }) : spring,
  );
}

/** Add velocity to keys: a physical "kick" that rings out through the spring. */
export function kickBody(body, velocities) {
  return mapBody(body, (key, spring) =>
    key in velocities ? Object.freeze({ ...spring, velocity: spring.velocity + velocities[key] }) : spring,
  );
}

export function bodyValues(body) {
  return Object.fromEntries(Object.entries(body).map(([key, spring]) => [key, spring.value]));
}

export function bodyVelocities(body) {
  return Object.fromEntries(Object.entries(body).map(([key, spring]) => [key, spring.velocity]));
}

export function isBodySettled(body, epsilon = SETTLE_EPSILON) {
  return Object.values(body).every((spring) => isSpringSettled(spring, epsilon));
}

const STRETCH_SPEED = 2800; // px/s that gives full stretch
const STRETCH_MAX = 0.32;

/** Velocity squash-and-stretch along screen axes: fast motion elongates the glass. */
export function velocityStretch(vx, vy) {
  const speed = Math.hypot(vx, vy);
  if (speed < 1) return { x: 1, y: 1 };
  const amount = Math.min(speed / STRETCH_SPEED, 1) * STRETCH_MAX;
  const ux = Math.abs(vx) / speed;
  const uy = Math.abs(vy) / speed;
  return {
    x: 1 + amount * ux - amount * 0.45 * uy,
    y: 1 + amount * uy - amount * 0.45 * ux,
  };
}
