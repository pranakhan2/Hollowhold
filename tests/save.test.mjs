// Saving and loading: a colony saved mid-work must come back the same, and its crew must be able to carry on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, makeWorld } from './core.mjs';
import * as S from '../src/sim/save.js';

const C = loadCore();
const FRAME_SECONDS = 0.05;

/** Steps a crew `seconds` of game time from `startSeconds`, while `keepGoing()` holds. Returns the time reached. */
function run(crew, startSeconds, untilSeconds, keepGoing = () => true) {
  let seconds = startSeconds;
  while (keepGoing() && seconds < untilSeconds) {
    seconds += FRAME_SECONDS;
    crew.update(FRAME_SECONDS, seconds * 1000);
  }
  return seconds;
}

/** A colony with history: a dig half done, loose stone and logs being hauled to a stockpile, trees and bushes marked. */
function busyColony() {
  const { W, home } = makeWorld(C, 'abc', { params: { mtn: 0.5, forest: 0.6 } });
  const N = W.N;
  const cellIndex = (x, y, z) => x + N * (z + N * y);
  // a two-deep dig beside home
  for (let z = home[2] + 2; z < home[2] + 7; z++) {
    for (let x = home[0] + 2; x < home[0] + 8; x++) {
      const top = W.hm[x + N * z];
      for (let y = top; y > top - 2; y--) {
        if (C.minable(W.vox[cellIndex(x, y, z)])) C.setDes(W, cellIndex(x, y, z), true);
      }
    }
  }
  // six stockpile tiles on the other side
  let tiles = 0;
  for (let z = home[2] - 4; z <= home[2] + 4 && tiles < 6; z++) {
    for (let x = home[0] - 4; x <= home[0] - 1 && tiles < 6; x++) {
      const y = W.hm[x + N * z] + 1;
      if (!C.standable(W, x, y, z)) continue;
      W.slots.set(cellIndex(x, y, z), C.newSlot());
      tiles++;
    }
  }
  // loose items to haul
  for (let k = 0; k < 10; k++) {
    const x = home[0] + 1 + (k % 3);
    const z = home[2] - 3 - ((k / 3) | 0);
    C.addItem(W, k % 4 ? 'stone' : 'logs', x, W.hm[x + N * z] + 1, z);
  }
  const near = (thing, distance) => Math.abs(thing.x - home[0]) < distance && Math.abs(thing.z - home[2]) < distance;
  const tree = W.trees.find((candidate) => near(candidate, 25));
  if (tree) tree.mark = true;
  for (const bush of W.bushes.filter((candidate) => near(candidate, 30)).slice(0, 3)) bush.mark = true;
  const crew = C.createCrew(W, { rand: C.mulberry(5) });
  run(crew, 0, 12);
  return { W, crew, home };
}

/** Everything about a world that a save must keep, as plain data to compare. */
const savedState = (W) => ({
  vox: Buffer.from(W.vox).toString('base64'),
  hm: [...W.hm],
  tgrid: [...W.tgrid],
  time: W.time,
  trees: W.trees.map(({ x, z, gone, mark, state }) => [x, z, gone, mark, state]),
  bushes: W.bushes.map(({ x, z, ripe, regrow, mark, gone }) => [x, z, ripe, regrow, mark, gone]),
  items: W.items.map((item) => [item.type, item.x, item.y, item.z, item.pile]),
  slots: [...W.slots].map(([cell, slot]) => [cell, slot.items.map((item) => W.items.indexOf(item))]),
  loose: [...W.itemAt].map(([cell, loose]) => [cell, loose.map((item) => W.items.indexOf(item))]),
  des: [...W.desSet].sort((a, b) => a - b),
  build: [...W.build].map(([cell, mark]) => [cell, mark.type]).sort((a, b) => a[0] - b[0]),
  part: [...W.part].sort((a, b) => a[0] - b[0]),
});

test('a colony saved mid-work loads back block for block and item for item', async () => {
  const { W, crew } = busyColony();
  assert.ok(W.desSet.size > 0 && W.items.length > 0, 'the save has unfinished work and items in it');
  const carrying = crew.cits.filter((person) => person.carry).length;
  // what IndexedDB does to it: compress, structured-clone, decompress
  const stored = structuredClone(await S.pack(S.snapshot(W, crew.cits, { note: 'hi' })));
  const { W: loaded, people } = S.restore(await S.unpack(stored));
  assert.deepEqual(savedState(loaded), savedState(W));
  assert.equal(stored.meta.note, 'hi');
  assert.equal(loaded.claim.size, 0, 'nobody holds a claim after loading');
  const loadedCrew = C.createCrew(loaded, {}, people);
  const identity = (person) => [person.name, person.c, person.look];
  assert.deepEqual(loadedCrew.cits.map(identity), crew.cits.map(identity));
  assert.equal(loadedCrew.cits.filter((person) => person.carry).length, carrying, 'carried items stay carried');
  for (const person of loadedCrew.cits) if (person.carry) assert.ok(loaded.items.includes(person.carry));
});

test('the loaded crew finishes the work and stocks the stockpile', () => {
  const { W, crew, home } = busyColony();
  const { W: loaded, people } = S.restore(S.snapshot(W, crew.cits));
  const total = loaded.desSet.size;
  const loadedCrew = C.createCrew(loaded, { rand: C.mulberry(9) }, people);
  // run until nothing is marked, carried or lying loose (not just until the digging stops: the crew may be off foraging)
  const workLeft = () => loaded.desSet.size || loaded.itemAt.size || loadedCrew.cits.some((person) => person.carry);
  run(loadedCrew, 0, 900, workLeft);
  assert.ok(loaded.desSet.size <= Math.max(2, total * 0.05), `${loaded.desSet.size} of ${total} marked blocks left`);
  assert.ok(loadedCrew.cits.every((person) => !person.carry), 'everything carried was put down');
  let stored = 0;
  for (const slot of loaded.slots.values()) stored += slot.items.length;
  assert.ok(stored > 0, 'items reached the stockpile');
  const isHome = (x, y, z) => x === home[0] && y === home[1] && z === home[2];
  assert.ok(loadedCrew.cits.every((person) => C.search(loaded, person.c, isHome, home)), 'nobody stranded');
});

test('a 192 world saves small, and an unknown save format is refused clearly', async () => {
  const { W } = makeWorld(C, 'size', { size: 192, params: { mtn: 0.2, sea: 25, forest: 0.4, rivers: 0.7 } });
  const crew = C.createCrew(W);
  const packed = await S.pack(S.snapshot(W, crew.cits));
  assert.ok(packed.vox.length < 400_000, `blocks compress to ${(packed.vox.length / 1024).toFixed(0)} KB`);
  assert.throws(() => S.restore({ ...packed, v: 99 }), /format 99/);
});

test('build marks and built blocks are saved; a save from before building (format 1) still loads', () => {
  const { W, crew, home } = busyColony();
  const N = W.N;
  const above = (dx, dz, up) => {
    const x = home[0] + dx;
    const z = home[2] + dz;
    return [x, W.hm[x + N * z] + up, z];
  };
  const [x, y, z] = above(-6, 3, 1);
  assert.ok(C.place(W, x, y, z, C.BRICK), 'a built block');
  const marked = above(-6, 5, 1);
  C.markBuild(W, marked[0] + N * (marked[2] + N * marked[1]), 'logs');
  const save = S.snapshot(W, crew.cits);
  const { W: loaded } = S.restore(structuredClone(save));
  assert.deepEqual(savedState(loaded), savedState(W));
  assert.equal(loaded.vox[x + N * (z + N * y)], C.BRICK);
  assert.equal(loaded.hm[x + N * z], y, 'the surface height counts the built block');
  assert.ok([...loaded.build.values()].every((mark) => mark.claim === null), 'nobody holds a build claim after loading');

  // the same colony as the previous version saved it: no build marks, format 1
  const old = structuredClone(save);
  delete old.build;
  old.v = 1;
  const { W: fromOld } = S.restore(old);
  assert.equal(fromOld.build.size, 0);
  assert.deepEqual(savedState(fromOld).vox, savedState(W).vox);
});

test('doors, windows and closed shutters survive a save', () => {
  const { W, crew, home } = busyColony();
  const N = W.N;
  const spots = [];
  for (let dz = -8; dz <= 8 && spots.length < 2; dz++) {
    const x = home[0] - 7;
    const z = home[2] + dz;
    const y = W.hm[x + N * z] + 1;
    if (C.buildable(W, x, y, z, C.DOOR) && !W.slots.has(x + N * (z + N * y))) spots.push([x, y, z]);
  }
  assert.equal(spots.length, 2);
  C.place(W, ...spots[0], C.DOOR);
  C.place(W, ...spots[1], C.WINDOW);
  const windowCell = spots[1][0] + N * (spots[1][2] + N * spots[1][1]);
  W.shut.add(windowCell);
  const { W: loaded } = S.restore(structuredClone(S.snapshot(W, crew.cits)));
  assert.deepEqual([...loaded.decor].sort(), [...W.decor].sort(), 'doors and windows found again');
  assert.ok(loaded.shut.has(windowCell), 'the shutters stay closed');
});
