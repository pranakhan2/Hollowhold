// The orbit camera: it circles a focus point (cam.tx, ty, tz) at yaw and pitch, keeps clear of rock and follows the
// ground.
import { W, cut, follow } from '../game/state.js';
import { setFollow } from '../ui/status.js';
import { clamp } from '../util/math.js';
import { H, OP } from '../world/blocks.js';
import { cv } from './scene.js';

const FOV = (50 * Math.PI) / 180;
const DEFAULT_SIZE = 128; // used before a world exists
const cam = { yaw: 0.75, pitch: 0.72, dist: 170, tx: 64, ty: 30, tz: 64 };

// cam.dist is the zoom the player asked for; camD is where the camera actually sits after keeping clear of rock
// (null until the first frame places it).
let camD = null;
// How far along the line of sight from the focus point the first open cell is; camHit sets it. Rock nearer than
// that is the hill the focus point is buried in, which the camera may pass through.
let camFree = 0;

const CLOSEST = 0.4; // nearest the camera gets to the focus point
const LENS_CLEARANCE = 0.3; // the bubble of air kept around the lens
const LENS_PROBES = [[0, 0, 0], [0.3, 0, 0], [-0.3, 0, 0], [0, 0.3, 0], [0, -0.3, 0], [0, 0, 0.3], [0, 0, -0.3]];
const GLIDE_IN_RATE = 16; // how fast the camera moves in when something gets in the way
const EASE_OUT_RATE = 3; // and back out once it clears
const PEEK_ANGLE = 0.2; // radians either side checked for walls coming into view
// Zoomed all the way out, the map's sides sit just beyond the screen's sides: the screen shows this share of its width.
const EDGE_MARGIN = 0.95;
const CLOSEST_ZOOM = 5;

/** The unit vector from the focus point toward the camera. */
function camDir() {
  const flat = Math.cos(cam.pitch);
  return [flat * Math.sin(cam.yaw), Math.sin(cam.pitch), flat * Math.cos(cam.yaw)];
}

/** Half the width of the view, in blocks, at `distance` from the camera (across the focus point). */
function halfViewWidth(distance) {
  const aspect = cv.clientWidth / cv.clientHeight || 1;
  return distance * Math.tan(FOV / 2) * aspect;
}

/** The furthest the camera may zoom out: where the view across the focus point is just narrower than the map. */
function maxZoom() {
  const N = W ? W.N : DEFAULT_SIZE;
  return Math.max(CLOSEST_ZOOM, ((N / 2) * EDGE_MARGIN) / halfViewWidth(1));
}

/**
 * Keeps the map's sides off the screen: limits the zoom (the screen can change shape, as when a phone turns), and
 * keeps the focus point far enough from the edges that the view across it stays on the map. The view's width runs
 * along the camera's right vector, (cos yaw, -sin yaw) on the ground, so each axis gets its share of it.
 */
function keepMapEdgesOffScreen() {
  if (cam.dist > maxZoom()) cam.dist = maxZoom();
  const N = W ? W.N : DEFAULT_SIZE;
  const halfWidth = halfViewWidth(camD ?? cam.dist);
  const clampAxis = (value, share) => {
    const margin = Math.abs(share) * halfWidth;
    return margin * 2 >= N ? N / 2 : clamp(value, margin, N - margin);
  };
  cam.tx = clampAxis(cam.tx, Math.cos(cam.yaw));
  cam.tz = clampAxis(cam.tz, Math.sin(cam.yaw));
}

/** The camera's position. */
function eyeOf() {
  const direction = camDir();
  const distance = camD ?? cam.dist;
  return [cam.tx + direction[0] * distance, cam.ty + direction[1] * distance, cam.tz + direction[2] * distance];
}

/**
 * The distance from the focus point to the first visible solid block along the camera's line of sight, up to
 * `maxDistance` (Infinity if clear). Solid blocks the ray starts inside (a focus point buried in a hillside) are
 * skipped. Walks the grid one cell boundary at a time (a 3D DDA).
 */
function camHit(maxDistance) {
  if (!W) return Infinity;
  const N = W.N;
  const top = Math.min(cut, H - 1);
  const direction = camDir();
  const start = [cam.tx, cam.ty, cam.tz];
  const cell = start.map(Math.floor);
  const step = direction.map(Math.sign);
  const nextBoundary = [0, 0, 0];
  const boundaryGap = [0, 0, 0];
  for (let axis = 0; axis < 3; axis++) {
    boundaryGap[axis] = step[axis] ? Math.abs(1 / direction[axis]) : Infinity;
    nextBoundary[axis] = step[axis] ? (cell[axis] + (step[axis] > 0 ? 1 : 0) - start[axis]) / direction[axis] : Infinity;
  }
  let travelled = 0;
  let insideStartingRock = true;
  camFree = 0;
  for (let n = 0; n < 4000 && travelled < maxDistance; n++) {
    const outside = cell[0] < 0 || cell[2] < 0 || cell[0] >= N || cell[2] >= N || cell[1] < 0 || cell[1] > top;
    if (outside) {
      // outside the visible world and heading further away from it: nothing more to hit
      const leaving =
        (cell[0] < 0 && step[0] <= 0) ||
        (cell[0] >= N && step[0] >= 0) ||
        (cell[2] < 0 && step[2] <= 0) ||
        (cell[2] >= N && step[2] >= 0) ||
        (cell[1] > top && step[1] >= 0);
      if (leaving) break;
    } else {
      const solid = OP[W.vox[cell[0] + N * (cell[2] + N * cell[1])]];
      if (solid && !insideStartingRock) return travelled;
      if (!solid && insideStartingRock) {
        insideStartingRock = false;
        camFree = travelled;
      }
    }
    const axis = nextBoundary[0] < nextBoundary[1] ? (nextBoundary[0] < nextBoundary[2] ? 0 : 2) : nextBoundary[1] < nextBoundary[2] ? 1 : 2;
    travelled = nextBoundary[axis];
    cell[axis] += step[axis];
    nextBoundary[axis] += boundaryGap[axis];
  }
  return Infinity;
}

/**
 * Whether the camera could sit `distance` from the focus point with a small bubble of air around the lens, so the
 * view never cuts into a cliff it is sliding along.
 */
function clearAt(distance) {
  if (!W || distance <= camFree + LENS_CLEARANCE) return true;
  const direction = camDir();
  const N = W.N;
  const top = Math.min(cut, H - 1);
  const eye = [cam.tx + direction[0] * distance, cam.ty + direction[1] * distance, cam.tz + direction[2] * distance];
  for (const [ox, oy, oz] of LENS_PROBES) {
    const x = Math.floor(eye[0] + ox);
    const y = Math.floor(eye[1] + oy);
    const z = Math.floor(eye[2] + oz);
    if (x >= 0 && z >= 0 && x < N && z < N && y >= 0 && y <= top && OP[W.vox[x + N * (z + N * y)]]) return false;
  }
  return true;
}

/**
 * Moves camD toward the zoom the player asked for: it glides in fast when something gets in the way, eases back
 * out when it clears, and never sits inside rock.
 */
function updateCamera(dt) {
  keepMapEdgesOffScreen();
  const hit = camHit(cam.dist + 1);
  // the hard limit: in front of the first block hit, and with clear air around the lens
  let hardLimit = Math.min(cam.dist, hit - 0.4);
  for (let i = 0; i < 120 && hardLimit > CLOSEST && !clearAt(hardLimit); i++) hardLimit -= 0.2;
  hardLimit = Math.max(CLOSEST, hardLimit);

  // peek a little either side, so turning toward a wall starts the glide in before the wall arrives
  const yaw = cam.yaw;
  let nearestHit = hit;
  for (const offset of [-PEEK_ANGLE, PEEK_ANGLE]) {
    cam.yaw = yaw + offset;
    nearestHit = Math.min(nearestHit, camHit(cam.dist + 1));
  }
  cam.yaw = yaw;

  const wanted = Math.min(hardLimit < cam.dist ? Math.max(CLOSEST, hardLimit - 0.4) : cam.dist, Math.max(CLOSEST, nearestHit - 0.9));
  if (camD === null) camD = wanted;
  const rate = wanted < camD ? GLIDE_IN_RATE : EASE_OUT_RATE;
  camD += (wanted - camD) * (1 - Math.exp(-dt * rate));
  if (camD > hardLimit) camD = hardLimit;
}

/** Puts the camera back to its starting view of the whole world. */
function resetCam() {
  const N = W ? W.N : DEFAULT_SIZE;
  Object.assign(cam, { yaw: 0.75, pitch: 0.72, dist: N * 1.35, tx: N / 2, ty: W ? W.sea : 30, tz: N / 2 });
  if (W) cam.ty = groundAt(cam.tx, cam.tz);
  camD = null;
}

/**
 * The height the camera should look at: a little above the highest visible ground (or water) around (x, z). Keeps
 * the orbit point out of the rock, which is what let the camera end up inside hills.
 */
function groundAt(x, z) {
  const N = W.N;
  const top = Math.min(cut, H - 1);
  let ground = W.sea;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const columnX = clamp(Math.floor(x) + dx, 0, N - 1);
      const columnZ = clamp(Math.floor(z) + dz, 0, N - 1);
      let y = top;
      while (y > 0 && !OP[W.vox[columnX + N * (columnZ + N * y)]]) y--;
      if (y > ground) ground = y;
    }
  }
  return ground + 1.2;
}

/** Orbits by a drag of (dx, dy) pixels. */
function rotate(dx, dy) {
  cam.yaw -= dx * 0.006;
  cam.pitch = clamp(cam.pitch + dy * 0.005, 0.12, 1.48);
}

/**
 * Zooms by `factor` (below 1 is in). Zooming in starts from where the camera actually is, so it responds at once
 * even when rock has pushed it closer than the asked-for zoom.
 */
function zoom(factor) {
  const base = factor < 1 && camD !== null ? Math.min(cam.dist, camD) : cam.dist;
  cam.dist = clamp(base * factor, CLOSEST_ZOOM, maxZoom());
}

/** Pans by a drag of (dx, dy) pixels, faster when zoomed out. Stops following anyone. */
function pan(dx, dy) {
  if (follow) setFollow(null);
  const speed = cam.dist * 0.0018;
  const sin = Math.sin(cam.yaw);
  const cos = Math.cos(cam.yaw);
  const N = W ? W.N : DEFAULT_SIZE;
  cam.tx = clamp(cam.tx - cos * dx * speed - sin * dy * speed, 0, N);
  cam.tz = clamp(cam.tz + sin * dx * speed - cos * dy * speed, 0, N);
}

export { FOV, cam, camD, camDir, eyeOf, camHit, clearAt, updateCamera, resetCam, groundAt, rotate, zoom, pan };
