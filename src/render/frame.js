// The frame loop: steps the simulation, moves the camera, and draws everything.
//
// Draw order matters: the sky first (no depth), then opaque terrain, models, bushes and people, then the
// see-through overlays, then water, and last the ghost of the terrain above the cut level.
import { audioFrame } from '../audio/audio.js';
import { CFG } from '../config.js';
import { SCALE, update } from '../game/crew.js';
import { W, cits, cut, drag, follow, sel, speed, tool, vis } from '../game/state.js';
import { ITEMS } from '../sim/items.js';
import { keys } from '../ui/input.js';
import { recordFrame } from '../ui/perf.js';
import { TOOLINFO } from '../ui/tools.js';
import { clamp } from '../util/math.js';
import { H, OP } from '../world/blocks.js';
import { FOV, cam, camD, eyeOf, groundAt, pan, updateCamera, zoom } from './camera.js';
import { chunks, flushDirty } from './chunks.js';
import { collectFittings } from './fittings.js';
import { ID4, U, buildV, bushBare, bushRipe, cv, dVao, desV, gl, lineV, models, pg, prevF, prevV, slotV, texBare, texCanopy, texRipe } from './gl.js';
import { RX4, RY4, S4, T4, lookAt, mul, persp } from './mat.js';
import { rebuildBushes } from './overlays.js';
import { drawSky, sky, updateSky } from './sky.js';

const SINK = CFG.crew.swimSink;
const GHOST = CFG.view.ghostOpacity;
const MAX_FRAME_SECONDS = 0.05; // longer frames (a stall, a hidden tab) are slowed down rather than skipped through
const FADE_PEOPLE = 4; // how many people the shader clears foliage for
const STONE_BRICKS = 8; // model index of the brick stack on stockpiles
const LOG_PILE = 3; // model index of the log pile
const BUILD_MARK_COLOUR = [0.3, 0.62, 1]; // blue, like a blueprint

/** Per-model instance data for this frame: 8 floats per copy (see gl.js). */
const instances = models.map(() => []);

function drawModel(model, matrix) {
  gl.uniformMatrix4fv(U.uModel, false, matrix);
  gl.bindVertexArray(model.vao);
  gl.drawArrays(gl.TRIANGLES, 0, model.count);
}

/** Draws a flat-coloured overlay (gl.js flatVao) in `colour` with opacity `alpha`. */
function drawFlat(overlay, mode, colour, alpha) {
  if (!overlay.n) return;
  gl.uniform3f(U.uFlatC, colour[0], colour[1], colour[2]);
  gl.uniform1f(U.uAlpha, alpha);
  gl.bindVertexArray(overlay.vao);
  gl.drawArrays(mode, 0, overlay.n);
}

/**
 * How far down a person is drawn for swimming. c.sink (0 to 1) is eased in and out by the crew step; a swimmer
 * floats with the water line about chest-high and bobs.
 */
function sunk(person, time) {
  const sinkAmount = person.sink || 0;
  if (!sinkAmount) return 0;
  return -SINK * sinkAmount + 0.04 * sinkAmount * Math.sin(time * 2.2 + person.id * 1.7);
}

/** Draws one person from their parts (models.js humanGeo), swinging legs and arms for walking, swimming or work. */
function drawCitizen(person, time) {
  const parts = person.parts;
  const swimming = (person.sink || 0) > 0.5 && person.mode !== 'work';
  const walking = person.mode === 'walk' && !swimming;
  const working = person.mode === 'work';
  const legSwing = walking ? Math.sin(person.phase) * 0.6 : swimming ? Math.sin(person.phase * 1.4) * 0.25 : 0;
  const bob = walking ? Math.abs(Math.sin(person.phase)) * 0.04 : 0;

  const base = mul(mul(T4(person.px, person.py + sunk(person, time), person.pz), RY4(person.face)), S4(SCALE));
  const upperBody = mul(base, T4(0, bob, 0));

  let rightArm = walking ? -legSwing * 0.8 : 0;
  let leftArm = walking ? legSwing * 0.8 : 0;
  if (swimming) {
    const stroke = person.phase * 0.7;
    rightArm = -1.6 + 1.2 * Math.sin(stroke);
    leftArm = -1.6 + 1.2 * Math.sin(stroke + Math.PI);
  }
  if (working && person.job.type === 'forage') {
    rightArm = -1.3 + 0.35 * Math.sin(person.act * 9);
    leftArm = -1.3 + 0.35 * Math.sin(person.act * 9 + 2);
  } else if (working) {
    // a tool swing every 0.85 s: raised slowly for 72% of it, then brought down hard
    const swing = (person.act % 0.85) / 0.85;
    rightArm = swing < 0.72 ? -1 - 1.8 * (swing / 0.72) : -2.8 + 1.8 * ((swing - 0.72) / 0.28);
    leftArm = rightArm * 0.35;
  }
  if (person.carry) {
    rightArm = leftArm = -1.25;
  }

  const toolArm = working && (person.job.type === 'mine' || person.job.type === 'build') ? parts.armP : working && person.job.type === 'fell' ? parts.armR : parts.armE;
  drawModel(parts.body, upperBody);
  drawModel(parts.legL, mul(base, mul(T4(-0.09, 0.36, 0), RX4(legSwing))));
  drawModel(parts.legR, mul(base, mul(T4(0.09, 0.36, 0), RX4(-legSwing))));
  drawModel(parts.armL, mul(upperBody, mul(T4(-0.255, 0.7, 0), RX4(leftArm))));
  drawModel(toolArm, mul(upperBody, mul(T4(0.255, 0.7, 0), RX4(rightArm))));
}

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

const fadePositions = new Float32Array(FADE_PEOPLE * 3);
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

  const pixelRatio = Math.min(devicePixelRatio || 1, CFG.view.maxPixelRatio);
  const width = Math.round(cv.clientWidth * pixelRatio);
  const height = Math.round(cv.clientHeight * pixelRatio);
  if (cv.width !== width || cv.height !== height) {
    cv.width = width;
    cv.height = height;
  }
  updateSky(time);
  const horizon = sky.horizon;
  gl.viewport(0, 0, width, height);
  gl.clearColor(horizon[0], horizon[1], horizon[2], 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  if (W) drawWorld(time, width / height, dt);
  // "meshing" also holds the sound and camera work, which is small next to rebuilding a chunk
  recordFrame(nowMs, meshStart - simStart, drawStart - meshStart, performance.now() - drawStart);
  requestAnimationFrame(frame);
}

function drawWorld(time, aspect, dt) {
  const eye = eyeOf();
  // the near plane moves in with the camera, so close-ups don't clip, and out with it, for depth precision
  const viewProjection = mul(persp(FOV, aspect, clamp(camD * 0.2, 0.04, 0.3), 5000), lookAt(eye, [cam.tx, cam.ty, cam.tz]));
  const N = W.N;
  drawSky(eye, aspect, time);

  gl.useProgram(pg);
  gl.uniformMatrix4fv(U.uM, false, viewProjection);
  gl.uniformMatrix4fv(U.uModel, false, ID4);
  gl.uniform1f(U.uT, time);
  gl.uniform3fv(U.uEye, eye);
  gl.uniform3fv(U.uSun, sky.sun);
  gl.uniform3fv(U.uFog, sky.horizon);
  gl.uniform1f(U.uFogN, camD + N * 0.35);
  gl.uniform1f(U.uFogF, camD + N * 1.7);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);
  gl.disable(gl.BLEND);
  gl.depthMask(true);
  gl.uniform1f(U.uWater, 0);
  gl.uniform1f(U.uAlpha, 1);
  gl.uniform1f(U.uFlat, 0);
  gl.uniform1f(U.uFade, 0);

  gl.uniform1f(U.uTer, 1);
  for (const chunk of chunks) {
    if (!chunk.o.count) continue;
    gl.bindVertexArray(chunk.o.vao);
    gl.drawElements(gl.TRIANGLES, chunk.o.count, gl.UNSIGNED_INT, 0);
  }
  gl.uniform1f(U.uTer, 0);

  const shown = cits.filter((person) => vis(person.c[1]));
  collectInstances(shown, time);
  collectFittings(W, instances, shown, vis, dt);
  const fadeCount = setFadePeople(shown, time);
  drawInstances(fadeCount);
  drawBushes();
  for (const person of shown) drawCitizen(person, time);
  gl.uniformMatrix4fv(U.uModel, false, ID4);
  gl.bindVertexArray(null);

  drawOverlays(shown);
  drawWater();
  if (cut < W.maxY) drawGhost();
  gl.depthMask(true);
  gl.disable(gl.BLEND);
  gl.bindVertexArray(null);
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
  let count = 0;
  for (const person of shown) {
    if (count >= FADE_PEOPLE) break;
    fadePositions[count * 3] = person.px;
    fadePositions[count * 3 + 1] = person.py + 0.7 + sunk(person, time);
    fadePositions[count * 3 + 2] = person.pz;
    count++;
  }
  gl.uniform3fv(U.uChar, fadePositions);
  gl.uniform1i(U.uNC, count);
  return count;
}

/** Draws every instanced model in one call each; trees (models 0 to 2) get the leaf texture and the fade. */
function drawInstances(fadeCount) {
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texCanopy);
  gl.uniform1i(U.uS, 0);
  gl.uniform1f(U.uTexK, 1.7);
  for (let k = 0; k < models.length; k++) {
    const model = models[k];
    const count = instances[k].length / 8;
    if (!count) continue;
    const isTree = k < 3;
    gl.uniform1f(U.uFade, isTree && fadeCount ? 2.2 + camD * 0.025 : 0);
    gl.uniform1f(U.uTex, isTree ? 1 : 0);
    gl.bindVertexArray(model.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, model.ib);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(instances[k]), gl.DYNAMIC_DRAW);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, model.count, count);
  }
  gl.uniform1f(U.uFade, 0);
  gl.uniform1f(U.uTex, 0);
}

/** Bushes are cut-out cubes seen from inside too, so they are drawn without back-face culling. */
function drawBushes() {
  if (!bushRipe.count && !bushBare.count) return;
  gl.disable(gl.CULL_FACE);
  gl.uniform1f(U.uTex, 1);
  gl.uniform1f(U.uTexK, 1);
  gl.activeTexture(gl.TEXTURE0);
  gl.uniform1i(U.uS, 0);
  for (const [mesh, texture] of [[bushRipe, texRipe], [bushBare, texBare]]) {
    if (!mesh.count) continue;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.bindVertexArray(mesh.vao);
    gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
  }
  gl.uniform1f(U.uTex, 0);
  gl.enable(gl.CULL_FACE);
}

/**
 * The see-through flat overlays: stockpile tiles, dig marks, shadows under people, the ring under the followed
 * person, the selection box and the region being dragged. Pulled slightly toward the camera so they sit on the
 * surfaces they mark without flickering.
 */
function drawOverlays(shown) {
  gl.uniform1f(U.uFlat, 1);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthMask(false);
  gl.enable(gl.POLYGON_OFFSET_FILL);
  gl.polygonOffset(-2, -2);
  drawFlat(slotV, gl.TRIANGLES, [0.95, 0.72, 0.35], 0.5);
  gl.disable(gl.CULL_FACE);
  drawFlat(desV, gl.TRIANGLES, [1, 0.45, 0.12], 0.42);
  drawFlat(buildV, gl.TRIANGLES, BUILD_MARK_COLOUR, 0.14);

  const DISC_VERTICES = 16;
  gl.uniform3f(U.uFlatC, 0, 0, 0);
  gl.uniform1f(U.uAlpha, 0.3);
  gl.bindVertexArray(dVao);
  for (const person of shown) {
    if (person.sink > 0.5) continue; // no shadow while swimming
    gl.uniformMatrix4fv(U.uModel, false, new Float32Array(T4(person.px, Math.round(person.py), person.pz)));
    gl.drawArrays(gl.TRIANGLE_FAN, 0, DISC_VERTICES);
  }
  if (follow && vis(follow.c[1])) {
    gl.uniform3f(U.uFlatC, 1, 0.55, 0.2);
    gl.uniform1f(U.uAlpha, 0.55);
    gl.uniformMatrix4fv(U.uModel, false, new Float32Array(mul(T4(follow.px, Math.round(follow.py) + 0.01, follow.pz), S4(1.35))));
    gl.drawArrays(gl.TRIANGLE_FAN, 0, DISC_VERTICES);
  }
  gl.uniformMatrix4fv(U.uModel, false, ID4);
  gl.disable(gl.POLYGON_OFFSET_FILL);
  gl.enable(gl.CULL_FACE);

  if (sel && tool === 'inspect' && sel.type !== 'cit') drawFlat(lineV, gl.LINES, [1, 0.55, 0.2], 1);
  if (drag) {
    gl.disable(gl.CULL_FACE);
    drawFlat(prevF, gl.TRIANGLES, TOOLINFO[tool].col, 0.2);
    gl.enable(gl.CULL_FACE);
    drawFlat(prevV, gl.LINES, [1, 1, 1], 1);
  }
  gl.uniform1f(U.uFlat, 0);
}

function drawWater() {
  gl.uniform1f(U.uWater, 1);
  gl.uniform1f(U.uAlpha, 0.8);
  for (const chunk of chunks) {
    if (!chunk.w.count) continue;
    gl.bindVertexArray(chunk.w.vao);
    gl.drawElements(gl.TRIANGLES, chunk.w.count, gl.UNSIGNED_INT, 0);
  }
}

/**
 * The terrain above the cut, as a one-layer ghost: a depth-only pass first, then a blended pass that draws only
 * where depth is EQUAL, so only the nearest ghost surface shows and the layers behind it don't pile up.
 */
function drawGhost() {
  gl.uniform1f(U.uWater, 0);
  gl.enable(gl.CULL_FACE);
  const drawGhostChunks = () => {
    for (const chunk of chunks) {
      if (!chunk.g.count) continue;
      gl.bindVertexArray(chunk.g.vao);
      gl.drawElements(gl.TRIANGLES, chunk.g.count, gl.UNSIGNED_INT, 0);
    }
  };
  gl.disable(gl.BLEND);
  gl.colorMask(false, false, false, false);
  gl.depthMask(true);
  drawGhostChunks();
  gl.colorMask(true, true, true, true);
  gl.depthMask(false);
  gl.depthFunc(gl.EQUAL);
  gl.enable(gl.BLEND);
  gl.uniform1f(U.uGhost, 1);
  gl.uniform1f(U.uCut, cut);
  gl.uniform1f(U.uAlpha, GHOST);
  drawGhostChunks();
  gl.uniform1f(U.uGhost, 0);
  gl.depthFunc(gl.LESS);
}

export { frame, drawModel, drawFlat, drawCitizen };
