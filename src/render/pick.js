// Picking: what is under a point on the screen. A ray from the camera is tested against people, trees and bushes
// (as boxes), then walked through the block grid.
import { SCALE } from '../game/crew.js';
import { W, cits, cut, vis } from '../game/state.js';
import { clamp, cross, nrm } from '../util/math.js';
import { H } from '../world/blocks.js';
import { TK } from '../world/gen.js';
import { FOV, cam, eyeOf } from './camera.js';
import { cv } from './scene.js';

// People are small and move, so a tap near one counts as a hit on them even when something is a little in front.
const PERSON_PRIORITY = 1.5;
// How many blocks the ray walks through at most.
const MAX_RAY_STEPS = 1200;

/**
 * Where the ray from `origin` along `direction` enters the box from `low` to `high`, as a distance along the ray
 * (0 if it starts inside), or null if it misses.
 */
function rayAABB(origin, direction, low, high) {
  let enter = 0;
  let exit = 1e9;
  for (let axis = 0; axis < 3; axis++) {
    if (Math.abs(direction[axis]) < 1e-9) {
      // parallel to this pair of sides: it hits only if it already runs between them
      if (origin[axis] < low[axis] || origin[axis] > high[axis]) return null;
      continue;
    }
    let near = (low[axis] - origin[axis]) / direction[axis];
    let far = (high[axis] - origin[axis]) / direction[axis];
    if (near > far) {
      const swap = near;
      near = far;
      far = swap;
    }
    enter = Math.max(enter, near);
    exit = Math.min(exit, far);
  }
  return enter <= exit ? enter : null;
}

/** A standing tree's pick box: its height, and a bit narrower than its canopy. */
function treeBox(tree) {
  const radius = TK[tree.kind].r * tree.s * 0.75;
  const height = TK[tree.kind].h * tree.s;
  return [
    [tree.x + 0.5 - radius, tree.y - 0.1, tree.z + 0.5 - radius],
    [tree.x + 0.5 + radius, tree.y + height, tree.z + 0.5 + radius],
  ];
}

/** A person's pick box. */
const citBox = (person) => [
  [person.px - 0.35, person.py, person.pz - 0.35],
  [person.px + 0.35, person.py + 1.3 * SCALE, person.pz + 0.35],
];

/** The direction of the ray through screen point (screenX, screenY), from the camera at `eye`. */
function rayThrough(screenX, screenY, eye) {
  const rect = cv.getBoundingClientRect();
  const forward = nrm([cam.tx - eye[0], cam.ty - eye[1], cam.tz - eye[2]]);
  const right = nrm(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const halfHeight = Math.tan(FOV / 2);
  const aspect = rect.width / rect.height;
  const across = (((screenX - rect.left) / rect.width) * 2 - 1) * halfHeight * aspect;
  const down = (1 - ((screenY - rect.top) / rect.height) * 2) * halfHeight;
  return nrm([
    forward[0] + right[0] * across + up[0] * down,
    forward[1] + right[1] * across + up[1] * down,
    forward[2] + right[2] * across + up[2] * down,
  ]);
}

/**
 * What is under screen point (screenX, screenY): { type: 'cit', c }, { type: 'tree', t }, { type: 'bush', b },
 * { type: 'block', x, y, z, b }, or null. With `things` false only blocks are picked.
 */
function pick(screenX, screenY, things) {
  if (!W) return null;
  const eye = eyeOf();
  const direction = rayThrough(screenX, screenY, eye);
  let best = null;
  let bestDistance = Infinity;
  if (things) {
    for (const person of cits) {
      if (!vis(person.c[1])) continue;
      const [low, high] = citBox(person);
      const distance = rayAABB(eye, direction, low, high);
      if (distance !== null && distance - PERSON_PRIORITY < bestDistance) {
        bestDistance = distance - PERSON_PRIORITY;
        best = { type: 'cit', c: person };
      }
    }
    for (const tree of W.trees) {
      if (tree.gone || tree.state || !vis(tree.y)) continue;
      const [low, high] = treeBox(tree);
      const distance = rayAABB(eye, direction, low, high);
      if (distance !== null && distance < bestDistance) {
        bestDistance = distance;
        best = { type: 'tree', t: tree };
      }
    }
    for (const bush of W.bushes) {
      if (bush.gone || !vis(bush.y)) continue;
      const distance = rayAABB(eye, direction, [bush.x, bush.y, bush.z], [bush.x + 1, bush.y + 0.85, bush.z + 1]);
      if (distance !== null && distance < bestDistance) {
        bestDistance = distance;
        best = { type: 'bush', b: bush };
      }
    }
  }
  const block = firstBlock(eye, direction, bestDistance);
  return block || best;
}

/**
 * The first visible block along the ray, if it is nearer than `limit`: walks the grid one cell boundary at a time
 * (a 3D DDA), starting where the ray enters the world box below the cut. The hit's `face` is the outward normal of
 * the face the ray came through, such as [0, 1, 0] for a top or [-1, 0, 0] for a side facing -x.
 */
function firstBlock(eye, direction, limit) {
  const N = W.N;
  const top = Math.min(cut, H - 1) + 1;
  const worldHigh = [N, top, N];
  const enter = rayAABB(eye, direction, [0, 0, 0], worldHigh);
  if (enter === null) return null;

  const start = [eye[0] + direction[0] * (enter + 1e-4), eye[1] + direction[1] * (enter + 1e-4), eye[2] + direction[2] * (enter + 1e-4)];
  const cell = start.map(Math.floor);
  const step = direction.map(Math.sign);
  // distance along the ray to the next boundary on each axis, and between boundaries
  const nextBoundary = [0, 0, 0];
  const boundaryGap = [0, 0, 0];
  let travelled = 0;
  // until the ray crosses a cell boundary it has come down through the top of the world box
  let face = [0, 1, 0];
  for (let axis = 0; axis < 3; axis++) {
    cell[axis] = clamp(cell[axis], 0, worldHigh[axis] - 1);
    boundaryGap[axis] = step[axis] ? Math.abs(1 / direction[axis]) : Infinity;
    nextBoundary[axis] = step[axis] ? (cell[axis] + (step[axis] > 0 ? 1 : 0) - start[axis]) / direction[axis] : Infinity;
  }
  for (let n = 0; n < MAX_RAY_STEPS; n++) {
    if (cell[0] < 0 || cell[1] < 0 || cell[2] < 0 || cell[0] >= N || cell[1] >= top || cell[2] >= N) break;
    if (enter + travelled > limit) break;
    const block = W.vox[cell[0] + N * (cell[2] + N * cell[1])];
    if (block) return { type: 'block', x: cell[0], y: cell[1], z: cell[2], b: block, face };
    const axis = nextBoundary[0] < nextBoundary[1] ? (nextBoundary[0] < nextBoundary[2] ? 0 : 2) : nextBoundary[1] < nextBoundary[2] ? 1 : 2;
    travelled = nextBoundary[axis];
    cell[axis] += step[axis];
    face = [0, 0, 0];
    face[axis] = -step[axis];
    nextBoundary[axis] += boundaryGap[axis];
  }
  return null;
}

export { rayAABB, treeBox, citBox, pick };
