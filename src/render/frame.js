// The frame loop: steps the simulation, moves the camera, brings the three.js scene up to date and renders it.
//
// The scene's objects live in scene.js, chunks.js, overlays.js, people.js and sky.js; each frame this file only
// tells them what has changed (who is where, which instances to draw, which overlays to show). Draw order is by
// renderOrder (scene.js ORDER): sky, opaque terrain, models and people, see-through overlays, water, and last the
// ghost of the terrain above the cut level.
import { audioFrame } from '../audio/audio.js';
import { CFG } from '../config.js';
import { update } from '../game/crew.js';
import { W, cits, cut, drag, follow, sel, speed, tool, vis } from '../game/state.js';
import { ITEMS } from '../sim/items.js';
import { keys } from '../ui/input.js';
import { recordFrame } from '../ui/perf.js';
import { TOOLINFO } from '../ui/tools.js';
import { clamp } from '../util/math.js';
import { H, OP } from '../world/blocks.js';
import { FOV, cam, camD, eyeOf, groundAt, pan, updateCamera, zoom } from './camera.js';
import { flushDirty } from './chunks.js';
import { collectFittings } from './fittings.js';
import { lineV, placeFollowRing, placeShadows, prevF, prevV, rebuildBushes, setDragColour } from './overlays.js';
import { poseFigure, sunk } from './people.js';
import { THREE, camera, cv, ghostDepthMaterial, ghostMaterial, models, renderer, scene, shared, treeMaterial, world } from './scene.js';
import { aimSky, sky, updateSky } from './sky.js';

const MAX_FRAME_SECONDS = 0.05; // longer frames (a stall, a hidden tab) are slowed down rather than skipped through
const FADE_PEOPLE = 4; // how many people the shader clears foliage for
const STONE_BRICKS = 8; // model index of the brick stack on stockpiles
const LOG_PILE = 3; // model index of the log pile
const FAR_PLANE = 5000;

/** Per-model instance data for this frame: 8 floats per copy (see scene.js InstancedModel). */
const instances = models.map(() => []);

camera.fov = (FOV * 180) / Math.PI;
const clearColour = new THREE.Color();

/** Keyboard controls (desktop): WASD or arrows pan, Q and E turn, + and - zoom. */
function handleKeys() {
  if (!keys.size) return;
  const PAN_STEP = 8;
  if (keys.has('w') || keys.has('arrowup')) pan(0, PAN_STEP);
  if (keys.has('s') || keys.has('arrowdown')) pan(0, -PAN_STEP);
  if (keys.has('a') || keys.has('arrowleft')) pan(PAN_STEP, 0);
  if (keys.has('d') || keys.has('arrowright')) pan(-PAN_STEP, 0);
  if (keys.has('q')) cam.yaw += 0.03;
  if (keys.has('e')) cam.yaw -= 0.03;
  if (keys.has('=') || keys.has('+')) zoom(0.97);
  if (keys.has('-')) zoom(1.03);
}

/**
 * Moves the camera's focus point: onto the followed person, or else up and down with the ground, never below the
 * highest visible block straight beneath it.
 */
function moveFocus(dt) {
  if (follow) {
    const rate = Math.min(1, dt * 4);
    cam.tx += (follow.px - cam.tx) * rate;
    cam.tz += (follow.pz - cam.tz) * rate;
    cam.ty += (follow.py + 0.8 - cam.ty) * rate;
    return;
  }
  if (!W) return;
  const ground = groundAt(cam.tx, cam.tz);
  // rise quickly (so it doesn't sink into a hill), settle more slowly
  cam.ty += (ground - cam.ty) * Math.min(1, dt * (ground > cam.ty ? 10 : 5));
  const N = W.N;
  const x = clamp(Math.floor(cam.tx), 0, N - 1);
  const z = clamp(Math.floor(cam.tz), 0, N - 1);
  let y = Math.min(cut, H - 1);
  while (y > 0 && !OP[W.vox[x + N * (z + N * y)]]) y--;
  if (cam.ty < y + 1.05) cam.ty = y + 1.05;
}

let lastSeconds = 0;

function frame(nowMs) {
  const time = nowMs / 1000;
  const dt = Math.min(MAX_FRAME_SECONDS, lastSeconds ? time - lastSeconds : 0);
  lastSeconds = time;
  handleKeys();
  const simStart = performance.now();
  for (let i = 0; i < speed; i++) update(dt, nowMs);
  const meshStart = performance.now();
  audioFrame(dt);
  moveFocus(dt);
  updateCamera(dt);
  if (W) {
    flushDirty();
    if (W.bushDirty) rebuildBushes();
  }
  const drawStart = performance.now();

  const aspect = fitCanvas();
  updateSky(time);
  const horizon = sky.horizon;
  clearColour.setRGB(horizon[0], horizon[1], horizon[2]);
  renderer.setClearColor(clearColour, 1);
  world.visible = !!W;
  if (W) updateScene(time, aspect, dt);
  renderer.render(scene, camera);
  // "meshing" also holds the sound and camera work, which is small next to rebuilding a chunk
  recordFrame(nowMs, meshStart - simStart, drawStart - meshStart, performance.now() - drawStart);
  requestAnimationFrame(frame);
}

/** Keeps the drawing buffer the size of the canvas on screen, in device pixels. Returns the aspect ratio. */
function fitCanvas() {
  const pixelRatio = Math.min(devicePixelRatio || 1, CFG.view.maxPixelRatio);
  const width = Math.round(cv.clientWidth * pixelRatio);
  const height = Math.round(cv.clientHeight * pixelRatio);
  // sized in device pixels directly (the CSS decides the canvas's size on the page, so its style is left alone)
  if (cv.width !== width || cv.height !== height) renderer.setSize(width, height, false);
  return width / height;
}

/** Brings everything in the scene up to date for this frame. */
function updateScene(time, aspect, dt) {
  const eye = eyeOf();
  camera.aspect = aspect;
  // the near plane moves in with the camera, so close-ups don't clip, and out with it, for depth precision
  camera.near = clamp(camD * 0.2, 0.04, 0.3);
  camera.far = FAR_PLANE;
  camera.position.set(eye[0], eye[1], eye[2]);
  camera.lookAt(cam.tx, cam.ty, cam.tz);
  camera.updateProjectionMatrix();
  aimSky(eye, aspect, time);

  const N = W.N;
  shared.uT.value = time;
  shared.uEye.value = eye;
  shared.uSun.value = sky.sun;
  shared.uFog.value = sky.horizon;
  shared.uFogN.value = camD + N * 0.35;
  shared.uFogF.value = camD + N * 1.7;
  shared.uCut.value = cut;

  const shown = cits.filter((person) => vis(person.c[1]));
  for (const person of cits) {
    person.figure.root.visible = shown.includes(person);
    if (person.figure.root.visible) poseFigure(person, time);
  }
  collectInstances(shown, time);
  collectFittings(W, instances, shown, vis, dt);
  models.forEach((model, index) => model.set(instances[index]));
  const fadeCount = setFadePeople(shown, time);
  treeMaterial.uniforms.uFade.value = fadeCount ? 2.2 + camD * 0.025 : 0;

  placeShadows(shown.filter((person) => !(person.sink > 0.5))); // no shadow while swimming
  placeFollowRing(follow && vis(follow.c[1]) ? follow : null);
  lineV.show(!!sel && tool === 'inspect' && sel.type !== 'cit');
  prevF.show(!!drag);
  prevV.show(!!drag);
  if (drag) setDragColour(TOOLINFO[tool].col);

  // the ghost is only there when the cut hides something
  const ghostShown = cut < W.maxY;
  ghostDepthMaterial.visible = ghostShown;
  ghostMaterial.visible = ghostShown;
}

// Where up to five things sit on one stockpile tile, for ore and berries: four corners, then one on top.
const HEAP_SPOTS = [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2], [0, 0]];

/** Fills `instances` with every tree, loose item, stockpiled item and carried item to draw this frame. */
function collectInstances(shown, time) {
  for (const list of instances) list.length = 0;
  for (const tree of W.trees) {
    if (tree.gone || !vis(tree.y)) continue;
    // marked trees are brightened
    instances[tree.kind].push(tree.x + 0.5, tree.y, tree.z + 0.5, tree.s, tree.rot, tree.tilt, tree.fd, tree.tint * (tree.mark ? 1.28 : 1));
  }
  // loose items in a cell spread out in a 2x2 grid and stack upward
  for (const loose of W.itemAt.values()) {
    if (!vis(loose[0].y)) continue;
    loose.forEach((item, j) =>
      instances[ITEMS[item.type].m].push(
        item.x + 0.5 + (j % 2) * 0.25 - 0.12,
        item.y + Math.floor(j / 2) * 0.3,
        item.z + 0.5 + ((j >> 1) % 2) * 0.2 - 0.1,
        item.type === 'logs' ? 0.7 : 1,
        item.rot,
        0,
        0,
        1,
      ),
    );
  }
  for (const slot of W.slots.values()) {
    const count = slot.items.length;
    if (!count) continue;
    const first = slot.items[0];
    if (!vis(first.y)) continue;
    const x = first.x + 0.5;
    const y = first.y + 0.03;
    const z = first.z + 0.5;
    if (first.type === 'stone') {
      // brick courses, each turned a quarter from the one below
      for (let k = 0; k < count; k++) instances[STONE_BRICKS].push(x, y + k * 0.145, z, 1, ((k % 2) * Math.PI) / 2, 0, 0, 1);
    } else if (first.type === 'logs') {
      for (let k = 0; k < count; k++) instances[LOG_PILE].push(x, y + k * 0.37, z, 0.42, ((k % 2) * Math.PI) / 2, 0, 0, 1);
    } else {
      for (let k = 0; k < count; k++) {
        const spot = HEAP_SPOTS[k];
        instances[ITEMS[first.type].m].push(x + spot[0], y + (k === 4 ? 0.16 : 0), z + spot[1], first.type === 'berries' ? 0.78 : 0.6, k * 1.3, 0, 0, 1);
      }
    }
  }
  // carried items, held in front of the chest
  for (const person of shown) {
    if (!person.carry) continue;
    instances[ITEMS[person.carry.type].m].push(
      person.px + Math.sin(person.face) * 0.45,
      person.py + 0.62 + sunk(person, time),
      person.pz + Math.cos(person.face) * 0.45,
      0.42,
      person.face + Math.PI / 2,
      0,
      0,
      1,
    );
  }
}

/** Tells the shader where the people are, so leaves turn see-through only along the line from the camera to each. */
function setFadePeople(shown, time) {
  const positions = shared.uChar.value;
  let count = 0;
  for (const person of shown) {
    if (count >= FADE_PEOPLE) break;
    positions[count * 3] = person.px;
    positions[count * 3 + 1] = person.py + 0.7 + sunk(person, time);
    positions[count * 3 + 2] = person.pz;
    count++;
  }
  shared.uNC.value = count;
  return count;
}

export { frame };
