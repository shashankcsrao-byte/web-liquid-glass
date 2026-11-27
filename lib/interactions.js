// Pointer handling that drives the spring bodies: hover lift, press squish,
// drag with velocity stretch, jelly release.

export const SCALE_TARGETS = Object.freeze({
  rest: Object.freeze({ sx: 1, sy: 1 }),
  hover: Object.freeze({ sx: 1.07, sy: 1.07 }),
  press: Object.freeze({ sx: 1.16, sy: 0.84 }),
});

export const SPRINGS = Object.freeze({
  scaleIn: Object.freeze({ stiffness: 520, damping: 26 }),
  scaleOut: Object.freeze({ stiffness: 300, damping: 7 }), // under-damped: jelly overshoot
  drag: Object.freeze({ stiffness: 900, damping: 48 }),
  release: Object.freeze({ stiffness: 160, damping: 8 }),
});

const DRAG_THRESHOLD_PX = 4;

/**
 * Shared drag state machine.
 * controls: { retarget(targets, config), offset() -> {dx, dy}, options }
 */
function createGesture(controls) {
  let drag = null;

  const down = (event) => {
    const { options } = controls;
    if (options.press) controls.retarget(SCALE_TARGETS.press, SPRINGS.scaleIn);
    if (!options.draggable) return;
    const offset = controls.offset();
    drag = {
      id: event.pointerId,
      originX: event.clientX - offset.dx,
      originY: event.clientY - offset.dy,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
    };
  };

  const move = (event) => {
    if (!drag || event.pointerId !== drag.id) return false;
    const travelled = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
    drag = { ...drag, moved: drag.moved || travelled > DRAG_THRESHOLD_PX };
    controls.retarget({ dx: event.clientX - drag.originX, dy: event.clientY - drag.originY }, SPRINGS.drag);
    return true;
  };

  const up = (event, stillHovered) => {
    const { options } = controls;
    if (drag && event.pointerId !== drag.id) return false; // another pointer lifted: keep this drag
    const wasDragging = drag !== null;
    if (wasDragging && options.snapBack) controls.retarget({ dx: 0, dy: 0 }, SPRINGS.release);
    const moved = wasDragging && drag.moved;
    drag = null;
    const scale = stillHovered && options.hover ? SCALE_TARGETS.hover : SCALE_TARGETS.rest;
    controls.retarget(scale, SPRINGS.scaleOut);
    return moved;
  };

  return { down, move, up, isDragging: () => drag !== null };
}

/** Wire a bound DOM element. Returns a detach function. */
export function attachElement(element, controls) {
  const gesture = createGesture(controls);
  let suppressClick = false;

  const onEnter = () => {
    if (controls.options.hover && !gesture.isDragging()) controls.retarget(SCALE_TARGETS.hover, SPRINGS.scaleIn);
  };
  const onLeave = () => {
    if (!gesture.isDragging()) controls.retarget(SCALE_TARGETS.rest, SPRINGS.scaleOut);
  };
  const onDown = (event) => {
    if (event.button !== 0 || gesture.isDragging()) return;
    suppressClick = false;
    if (controls.options.draggable) element.setPointerCapture(event.pointerId);
    gesture.down(event);
  };
  const onMove = (event) => gesture.move(event);
  const onUp = (event) => {
    // Only a completed drag swallows the click that follows; a cancel never does.
    const moved = gesture.up(event, element.matches(':hover'));
    suppressClick = event.type === 'pointerup' && moved;
  };
  const onClick = (event) => {
    if (!suppressClick) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  const listeners = [
    ['pointerenter', onEnter], ['pointerleave', onLeave], ['pointerdown', onDown],
    ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp], ['click', onClick, true],
  ];
  listeners.forEach(([type, fn, capture]) => element.addEventListener(type, fn, capture));
  return () => listeners.forEach(([type, fn, capture]) => element.removeEventListener(type, fn, capture));
}

/**
 * Drag free blobs (shapes with no element) by hit-testing pointer events on the container.
 * hitTest(x, y) -> blob id or null (x, y relative to container). controlsFor(id) -> controls.
 */
export function attachBlobDragging(container, { hitTest, controlsFor, isBoundTarget, getOrigin }) {
  let active = null; // { id, gesture, pointerId }

  const local = (event) => {
    const rect = getOrigin();
    return [event.clientX - rect.left, event.clientY - rect.top];
  };

  const onDown = (event) => {
    if (active || event.button !== 0 || isBoundTarget(event.target)) return;
    const id = hitTest(...local(event));
    if (id === null) return;
    const controls = controlsFor(id);
    if (!controls) return;
    const gesture = createGesture(controls);
    container.setPointerCapture(event.pointerId);
    gesture.down(event);
    active = { id, gesture, pointerId: event.pointerId };
    event.preventDefault();
  };
  const onMove = (event) => {
    if (active) active.gesture.move(event);
    else container.style.cursor = hitTest(...local(event)) === null ? '' : 'grab';
  };
  const onUp = (event) => {
    if (!active || event.pointerId !== active.pointerId) return;
    active.gesture.up(event, false);
    active = null;
  };

  const listeners = [['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp]];
  listeners.forEach(([type, fn]) => container.addEventListener(type, fn));
  return () => listeners.forEach(([type, fn]) => container.removeEventListener(type, fn));
}
