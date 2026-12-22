// Touch, mouse and keyboard input on the canvas. One finger orbits, or draws a region while a tool is active; two
// fingers pan, pinch-zoom and twist. A mouse pans with the middle or right button, or with Shift, Ctrl or Alt held.
import { cut, drag, set, tool } from '../game/state.js';
import { setCut } from '../game/world.js';
import { cam, pan, rotate, zoom } from '../render/camera.js';
import { prevF, prevV } from '../render/overlays.js';
import { cv } from '../render/scene.js';
import { pick } from '../render/pick.js';
import { renderCard } from './card.js';
import { closeSheets, openSheet } from './sheets.js';
import { applyRegion, preview, setTool } from './tools.js';

// A press counts as a tap (select) if it moves less than this many pixels and lasts less than TAP_MS.
const TAP_SLOP = 6;
const TAP_MS = 500;

/** The pointers currently down: id -> { x, y, b (button), mod (a modifier key held) }. */
const pointers = new Map();
/** The one-finger press in progress, to tell a tap from a drag: { x, y, t (start time), moved }. */
let gesture = null;
/** The keys held down (lower case), read every frame by frame.js. */
const keys = new Set();

/** The two pointers' centre, spread and angle. */
function twoFingers() {
  const [first, second] = [...pointers.values()];
  return {
    c: [(first.x + second.x) / 2, (first.y + second.y) / 2],
    s: Math.hypot(first.x - second.x, first.y - second.y),
    ang: Math.atan2(second.y - first.y, second.x - first.x),
  };
}

function cancelDrag() {
  set.drag(null);
  prevV.clear();
  prevF.clear();
  renderCard();
}

function onPointerDown(event) {
  cv.setPointerCapture(event.pointerId);
  const modifier = event.shiftKey || event.ctrlKey || event.altKey;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, b: event.button, mod: modifier });
  if (pointers.size === 1) {
    gesture = { x: event.clientX, y: event.clientY, t: performance.now(), moved: false };
    // touching the map closes the sheet over it, except View, which is for adjusting while looking
    if (openSheet && openSheet !== 'view') closeSheets();
    if (tool !== 'inspect' && event.button === 0 && !modifier) {
      const hit = pick(event.clientX, event.clientY, false);
      if (hit && hit.type === 'block') {
        set.drag({ a: hit, b: hit });
        preview();
      }
    }
  } else {
    // a second finger turns the gesture into a camera move, and drops any region being drawn
    gesture = null;
    if (drag) cancelDrag();
  }
}

function onPointerMove(event) {
  const pointer = pointers.get(event.pointerId);
  if (!pointer) return;
  if (pointers.size === 1) {
    if (gesture && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) > TAP_SLOP) gesture.moved = true;
    if (drag) {
      const hit = pick(event.clientX, event.clientY, false);
      const movedToNewBlock = hit && hit.type === 'block' && (hit.x !== drag.b.x || hit.z !== drag.b.z || hit.y !== drag.b.y);
      if (movedToNewBlock) {
        drag.b = hit;
        preview();
      }
    } else if (pointer.b === 1 || pointer.b === 2 || pointer.mod) {
      pan(event.clientX - pointer.x, event.clientY - pointer.y);
    } else {
      rotate(event.clientX - pointer.x, event.clientY - pointer.y);
    }
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    return;
  }
  const before = twoFingers();
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  const after = twoFingers();
  if (before.s > 0 && after.s > 0) zoom(before.s / after.s);
  pan(after.c[0] - before.c[0], after.c[1] - before.c[1]);
  let twist = after.ang - before.ang;
  twist = Math.atan2(Math.sin(twist), Math.cos(twist)); // the shortest way round
  cam.yaw += twist;
}

function onPointerUp(event) {
  if (pointers.size === 1 && event.type === 'pointerup') {
    if (drag) {
      applyRegion(drag.a, drag.b);
      cancelDrag();
    } else if (gesture && !gesture.moved && performance.now() - gesture.t < TAP_MS && tool === 'inspect') {
      set.sel(pick(event.clientX, event.clientY, true));
      renderCard();
    }
  }
  pointers.delete(event.pointerId);
  gesture = null;
}

/** Desktop keys: , and . move the cut level, Escape drops the tool and closes sheets; others are held for frame.js. */
function onKeyDown(event) {
  if (event.target.closest('input,select')) return;
  const key = event.key.toLowerCase();
  if (key === ',' || key === '<') {
    setCut(cut - 1);
    return;
  }
  if (key === '.' || key === '>') {
    setCut(cut + 1);
    return;
  }
  if (key === 'escape') {
    setTool('inspect');
    closeSheets();
    return;
  }
  keys.add(key);
}

function initInput() {
  cv.addEventListener('pointerdown', onPointerDown);
  cv.addEventListener('pointermove', onPointerMove);
  cv.addEventListener('pointerup', onPointerUp);
  cv.addEventListener('pointercancel', onPointerUp);
  cv.addEventListener('contextmenu', (event) => event.preventDefault());
  cv.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      zoom(Math.exp(event.deltaY * 0.0012));
    },
    { passive: false },
  );
  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', (event) => keys.delete(event.key.toLowerCase()));
  addEventListener('blur', () => keys.clear());
}

export { keys, initInput };
