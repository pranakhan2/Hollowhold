// The crew in the game: sim/crew.js plus the 3D models for each person, redraws after digs and falling trees, and
// regular refreshes of the status pill.
import { CFG } from '../config.js';
import { humanGeo } from '../models.js';
import { markDirty } from '../render/chunks.js';
import { gl, mkModel } from '../render/gl.js';
import { rebuildMarks, rebuildSlots } from '../render/overlays.js';
import { CREW, JOBS, createCrew } from '../sim/crew.js';
import { renderCard } from '../ui/card.js';
import { buildPeople, say, status } from '../ui/status.js';
import { W, cits, msgT, sel, set } from './state.js';

const SCALE = CFG.crew.drawScale;
const STATUS_EVERY_SECONDS = 0.3;
// A falling tree's shade and the ground it lands on reach this far.
const TREE_REDRAW_RADIUS = 6;

let crew = null;
let secondsToStatus = 0;

/** Replaces the crew: new people for a new world, or `people` from a save. */
function spawnCrew(people) {
  for (const person of cits) for (const part in person.parts) gl.deleteVertexArray(person.parts[part].vao);
  crew = createCrew(W, { say, dug, built, felled }, people);
  for (const person of crew.cits) {
    const parts = humanGeo(person.look);
    for (const part in parts) parts[part] = mkModel(parts[part], false);
    person.parts = parts;
  }
  set.cits(crew.cits);
  buildPeople();
}

/** Called by the crew when block (x, y, z) has been dug. */
function dug([x, y, z]) {
  markDirty(x, z, 1);
  rebuildMarks();
  rebuildSlots();
  if (sel && sel.type === 'block' && sel.x === x && sel.y === y && sel.z === z) {
    set.sel(null);
    renderCard();
  }
}

/** Called by the crew when a block has been built in cell (x, y, z). */
function built([x, y, z]) {
  markDirty(x, z, 1);
  rebuildMarks();
}

/** Called by the crew when a tree has come down. */
function felled(tree) {
  markDirty(tree.x, tree.z, TREE_REDRAW_RADIUS);
  if (sel && sel.t === tree) {
    set.sel(null);
    renderCard();
  }
}

/** Steps the crew by dt seconds, counts down the status message, and refreshes the status now and then. */
function update(dt, now) {
  if (!W || !cits.length) return;
  crew.update(dt, now);
  if (msgT > 0) {
    set.msgT(msgT - dt);
    if (msgT <= 0) status();
  }
  secondsToStatus -= dt;
  if (secondsToStatus < 0) {
    secondsToStatus = STATUS_EVERY_SECONDS;
    status();
  }
}

const done = (person) => crew.done(person);
const abort = (person) => crew.abort(person);

export { CREW, JOBS, SCALE, spawnCrew, update, done, abort };
