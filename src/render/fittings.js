// Doors and windows (W.decor) as models: a door that swings open for whoever walks through, and a window frame with
// two shutters that fold out flat against the wall when open (W.shut holds the windows closed by the player).
//
// The world stores only which block a cell holds, so which way a door or window faces is worked out from its
// neighbours each frame: it lies along the wall it is set in, and a window's outside is the more open side. How far
// each door and shutter has swung is drawing state only, kept here and never saved.
import { DOOR, OP } from '../world/blocks.js';

const DOOR_MODEL = 10;
const WINDOW_MODEL = 11;
const SHUTTER_MODEL = 12;
/** Swinging speed, in radians per second. */
const SWING_SPEED = 5;
/** How far a door opens, and shutters fold (flat against the wall). */
const DOOR_OPEN = Math.PI / 2;
const SHUTTERS_OPEN = Math.PI;
/** How close, across the wall and along it, someone must be for a door to open for them. */
const DOOR_REACH_ACROSS = 1.3;
const DOOR_REACH_ALONG = 0.6;
/** How far out on each side of a window to count open cells, to tell outside from inside. */
const LOOK_OUT = 4;

/** Per door or window cell: { angle, side }, how far it has swung and, for a door, to which side. */
const swings = new Map();

/**
 * Which way the fitting in cell (x, y, z) faces: `along`, the direction of the wall it is set in ([1, 0] or [0, 1]
 * in x and z), and `out`, the normal pointing to its more open side (outside, for a window).
 */
function facing(W, x, y, z) {
  const N = W.N;
  const solid = (cellX, cellZ) => cellX >= 0 && cellZ >= 0 && cellX < N && cellZ < N && OP[W.vox[cellX + N * (cellZ + N * y)]] === 1;
  const wallAlongX = solid(x - 1, z) + solid(x + 1, z);
  const wallAlongZ = solid(x, z - 1) + solid(x, z + 1);
  const along = wallAlongX >= wallAlongZ ? [1, 0] : [0, 1];
  const normal = [-along[1], along[0]];
  const openness = (sign) => {
    let count = 0;
    for (let distance = 1; distance <= LOOK_OUT; distance++) {
      for (let offset = -1; offset <= 1; offset++) {
        const cellX = x + sign * normal[0] * distance + along[0] * offset;
        const cellZ = z + sign * normal[1] * distance + along[1] * offset;
        if (cellX < 0 || cellZ < 0 || cellX >= N || cellZ >= N) continue;
        if (!OP[W.vox[cellX + N * (cellZ + N * y)]]) count++;
        if (W.hm[cellX + N * cellZ] < y) count++; // open to the sky counts double: rooms have roofs
      }
    }
    return count;
  };
  const outSign = openness(-1) > openness(1) ? -1 : 1;
  return { along, out: [normal[0] * outSign, normal[1] * outSign] };
}

/** Moves `current` toward `target` by at most `step`. */
function approach(current, target, step) {
  if (Math.abs(target - current) <= step) return target;
  return current + Math.sign(target - current) * step;
}

/** The model's turn for a hinged part whose free edge points along `direction` ([x, z]); see the vertex shader. */
const turnToward = (direction) => Math.atan2(-direction[1], direction[0]);

/**
 * Who, if anyone, is walking through the door at (x, y, z) with wall direction `along` and normal `normal`: the side
 * of the wall (+1 or -1 along the normal) they are on, or 0.
 */
function doorUser(people, x, y, z, along, normal) {
  for (const person of people) {
    if (Math.abs(person.c[1] - y) > 1) continue;
    const offsetX = person.px - (x + 0.5);
    const offsetZ = person.pz - (z + 0.5);
    const across = offsetX * normal[0] + offsetZ * normal[1];
    const sideways = offsetX * along[0] + offsetZ * along[1];
    if (Math.abs(across) < DOOR_REACH_ACROSS && Math.abs(sideways) < DOOR_REACH_ALONG) return across >= 0 ? 1 : -1;
  }
  return 0;
}

/**
 * Adds a door, or a window frame and its shutters, for every fitting at a shown level to `instances` (8 floats per
 * copy, see scene.js), swinging each part `seconds` further toward where it should be.
 */
function collectFittings(W, instances, people, isShown, seconds) {
  const N = W.N;
  const layerSize = N * N;
  const maxStep = SWING_SPEED * seconds;
  for (const cell of swings.keys()) if (!W.decor.has(cell)) swings.delete(cell);
  for (const cell of W.decor) {
    const y = Math.floor(cell / layerSize);
    if (!isShown(y)) continue;
    const x = cell % N;
    const z = Math.floor((cell % layerSize) / N);
    const { along, out } = facing(W, x, y, z);
    let swing = swings.get(cell);
    if (!swing) {
      swing = { angle: 0, side: 1 };
      swings.set(cell, swing);
    }
    const centreX = x + 0.5;
    const centreZ = z + 0.5;
    if (W.vox[cell] === DOOR) {
      const user = doorUser(people, x, y, z, along, out);
      // a door opens away from whoever comes through, and keeps that side until it has shut again
      if (user && swing.angle === 0) swing.side = -user;
      swing.angle = approach(swing.angle, user ? DOOR_OPEN : 0, maxStep);
      const swingTo = [out[0] * swing.side, out[1] * swing.side];
      const direction = [Math.cos(swing.angle) * along[0] + Math.sin(swing.angle) * swingTo[0], Math.cos(swing.angle) * along[1] + Math.sin(swing.angle) * swingTo[1]];
      const hingeX = centreX - along[0] * 0.49;
      const hingeZ = centreZ - along[1] * 0.49;
      instances[DOOR_MODEL].push(hingeX, y, hingeZ, 1, turnToward(direction), 0, 0, 1);
      continue;
    }
    instances[WINDOW_MODEL].push(centreX - along[0] * 0.5, y, centreZ - along[1] * 0.5, 1, turnToward(along), 0, 0, 1);
    swing.angle = approach(swing.angle, W.shut.has(cell) ? 0 : SHUTTERS_OPEN, maxStep);
    // hinged on the outer face at either side of the opening, folding outward
    const cos = Math.cos(swing.angle);
    const sin = Math.sin(swing.angle);
    const faceX = centreX + out[0] * 0.53;
    const faceZ = centreZ + out[1] * 0.53;
    for (const side of [-1, 1]) {
      const towardMiddle = [-side * along[0], -side * along[1]];
      const direction = [cos * towardMiddle[0] + sin * out[0], cos * towardMiddle[1] + sin * out[1]];
      instances[SHUTTER_MODEL].push(faceX + side * along[0] * 0.5, y, faceZ + side * along[1] * 0.5, 1, turnToward(direction), 0, 0, 1);
    }
  }
}

export { collectFittings, facing };
