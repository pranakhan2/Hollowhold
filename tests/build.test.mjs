// Building: placing blocks keeps the world's derived data right, and the safety rule never strands anyone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from './core.mjs';

const C = loadCore();

/** A flat stone world of size N, ground at height 10 (people stand at 11), with no trees or bushes. */
function flatWorld(N = 32) {
  const vox = new Uint8Array(N * N * C.H);
  for (let i = 0; i < N * N; i++) for (let y = 0; y <= 10; y++) vox[i + N * N * y] = y ? C.STONE : C.BEDROCK;
  const W = { N, vox, hm: new Int16Array(N * N).fill(10), tgrid: new Int32Array(N * N), trees: [], bushes: [], sea: 1, seed: 1 };
  C.initWorldState(W);
  return W;
}

/**
 * A 3x3 pit two deep (x and z 10 to 12) in a flat world, whose only way out is one step block on its +z side at
 * (11, 9, 12): from the pit floor (standing at 9) up onto the step (10) and out onto the ground (11).
 */
function pitWorld() {
  const W = flatWorld();
  const N = W.N;
  for (let z = 10; z <= 12; z++) for (let x = 10; x <= 12; x++) for (let y = 9; y <= 10; y++) W.vox[x + N * (z + N * y)] = C.AIR;
  W.vox[11 + N * (12 + N * 9)] = C.STONE;
  for (let z = 10; z <= 12; z++) for (let x = 10; x <= 12; x++) W.hm[x + N * z] = 8;
  W.hm[11 + N * 12] = 9;
  return W;
}

test('placing a block keeps the surface height and sky light exact, and lifts loose items onto it', () => {
  const W = flatWorld();
  const N = W.N;
  C.skyTable(W);
  const cell = 5 + N * (5 + N * 11);
  C.markBuild(W, cell, 'stone');
  const pebble = C.addItem(W, 'coal', 5, 11, 5);
  assert.ok(C.place(W, 5, 11, 5, C.BRICK));
  assert.equal(W.vox[cell], C.BRICK);
  assert.equal(W.hm[5 + N * 5], 11, 'the column is one higher');
  assert.ok(!W.build.has(cell), 'the mark is cleared');
  assert.equal(pebble.y, 12, 'the item sits on the new block');
  assert.ok(W.itemAt.has(cell + N * N) && !W.itemAt.has(cell));
  const kept = W.skyT.slice();
  C.skyTable(W);
  assert.deepEqual(kept, W.skyT, 'the sky light table matches one rebuilt from scratch');
  // and digging it gives the stone back, every time
  assert.equal(C.dig(W, 5, 11, 5), C.BRICK);
  assert.ok(W.items.some((item) => item.type === 'stone'), 'stone back');
});

test('nothing is built into water, mid-air, a tree, a bush, a stockpile tile or a block about to be dug', () => {
  const W = flatWorld();
  const N = W.N;
  const at = (x, y, z) => x + N * (z + N * y);
  assert.ok(C.buildable(W, 3, 11, 3), 'open ground');
  assert.ok(!C.buildable(W, 3, 12, 3), 'nothing underneath');
  assert.ok(!C.buildable(W, 3, 10, 3), 'already solid');
  W.vox[at(4, 11, 4)] = C.WATER;
  assert.ok(!C.buildable(W, 4, 11, 4), 'water');
  W.trees.push({ x: 6, y: 11, z: 6 });
  W.tgrid[6 + N * 6] = 1;
  assert.ok(!C.buildable(W, 6, 11, 6) && !C.buildable(W, 6, 13, 6), 'tree trunk and canopy');
  W.bushAt.set(at(7, 11, 7), { x: 7, y: 11, z: 7 });
  assert.ok(!C.buildable(W, 7, 11, 7), 'bush');
  W.slots.set(at(8, 11, 8), C.newSlot());
  assert.ok(!C.buildable(W, 8, 11, 8), 'stockpile tile');
  C.setDes(W, at(9, 10, 9), true);
  assert.ok(!C.buildable(W, 9, 11, 9), 'on a block marked for digging');
});

test('the safety check never walls in a person or an item, but may seal an empty pocket', () => {
  const W = pitWorld();
  const N = W.N;
  const outside = [11, 11, 14];
  const pitFloor = 10 + N * (10 + N * 9);
  // on top of the step: the pit floor would be two below the way out
  assert.ok(C.buildable(W, 11, 10, 12));
  assert.ok(!C.safeBuild(W, outside, [11, 10, 12], C.BRICK, new Set([pitFloor])), 'someone is in the pit');
  C.addItem(W, 'stone', 10, 9, 10);
  assert.ok(!C.safeBuild(W, outside, [11, 10, 12], C.BRICK), 'a stone lies in the pit');
  W.items.length = 0;
  W.itemAt.clear();
  assert.ok(C.safeBuild(W, outside, [11, 10, 12], C.BRICK), 'an empty pit may be closed off');
  // a block on the pit floor beside the step leaves the step usable, even with someone in the pit
  assert.ok(C.safeBuild(W, outside, [10, 9, 11], C.BRICK, new Set([pitFloor])), 'filling part of the pit');
  assert.equal(W.vox[11 + N * (12 + N * 10)], C.AIR, 'the check leaves the world as it was');
});

test('the safety check never splits the world: cutting off a big area counts as walling something in', () => {
  // a wall across the whole map with one gap; closing the gap would split the world in two
  const W = flatWorld(48);
  const N = W.N;
  for (let z = 0; z < N; z++) {
    if (z === 20) continue;
    for (const y of [11, 12]) W.vox[24 + N * (z + N * y)] = C.STONE;
  }
  W.vox[24 + N * (20 + N * 11)] = C.STONE; // the gap is one block high: still a step up and over
  assert.ok(!C.safeBuild(W, [22, 11, 20], [24, 12, 20], C.BRICK), 'closing the gap');
});

/**
 * A crew of four on a flat world with a stockpile next to them holding `stock` ({ type: count }), and the cells
 * from `marks` ([x, y, z, type], relative to where the crew spawned) marked for building. Runs the real crew loop
 * until everything is built or `seconds` pass. Returns { W, crew, home, built (count), events (sounds emitted) }.
 */
function buildSim(stock, marks, seconds = 600) {
  const W = flatWorld(40);
  const N = W.N;
  C.label(W);
  const crew = C.createCrew(W, { rand: C.mulberry(2) });
  const home = crew.cits[0].c.slice();
  // stockpile tiles in a row behind the crew, filled as a hauler would
  let tile = 0;
  for (const [type, count] of Object.entries(stock)) {
    for (let k = 0; k < count; k++) {
      const x = home[0] - 3 - (tile % 6);
      const z = home[2] - 3 - Math.floor(tile / 6);
      const cell = x + N * (z + N * 11);
      if (!W.slots.has(cell)) W.slots.set(cell, C.newSlot());
      C.addItem(W, type, x, 11, z);
      if (W.slots.get(cell).items.length >= C.CAP[type]) tile++;
    }
    tile++;
  }
  for (const [dx, y, dz, type] of marks) C.markBuild(W, home[0] + dx + N * (home[2] + dz + N * y), type);
  const total = W.build.size;
  let time = 0;
  while (W.build.size && time < seconds) {
    time += 0.05;
    crew.update(0.05, time * 1000);
  }
  return { W, crew, home, built: total - W.build.size, time };
}

/** Whether every person can walk to `home`, and nobody stands inside a block. */
function everyoneFree(W, crew, home) {
  const isHome = (x, y, z) => x === home[0] && y === home[1] && z === home[2];
  return crew.cits.every((person) => C.walkable(W, ...person.c) && C.search(W, person.c, isHome, home));
}

test('the crew fetches material from the stockpile and builds a stone wall two high and a plank wall', () => {
  const marks = [];
  for (let dx = 3; dx <= 8; dx++) for (const y of [11, 12]) marks.push([dx, y, 4, 'stone']);
  for (let dz = 6; dz <= 7; dz++) marks.push([3, 11, dz, 'logs']);
  const { W, crew, home, built, time } = buildSim({ stone: 14, logs: 3 }, marks);
  const N = W.N;
  assert.equal(built, marks.length, `built ${built}/${marks.length} in ${time.toFixed(0)} s`);
  for (const [dx, y, dz, type] of marks) {
    assert.equal(W.vox[home[0] + dx + N * (home[2] + dz + N * y)], type === 'stone' ? C.BRICK : C.WOOD);
  }
  const left = (type) => W.items.filter((item) => item.type === type).length;
  assert.equal(left('stone'), 14 - 12, 'one stone per block');
  assert.equal(left('logs'), 3 - 2, 'one log per block');
  assert.ok(crew.cits.every((person) => !person.carry), 'nobody left holding material');
  assert.ok(everyoneFree(W, crew, home), 'everyone can still walk home');
});

test('a ring of wall closes into a sealed room, and never shuts anyone in', () => {
  // a 6x6 ring two high around open ground, with the crew working all around it
  const marks = [];
  for (let k = 0; k < 6; k++) {
    for (const y of [11, 12]) {
      marks.push([2 + k, y, 2, 'stone'], [2 + k, y, 7, 'stone']);
      if (k > 0 && k < 5) marks.push([2, y, 2 + k, 'stone'], [7, y, 2 + k, 'stone']);
    }
  }
  const { W, crew, home, built } = buildSim({ stone: 45 }, marks, 400);
  assert.equal(built, marks.length, `built ${built}/${marks.length}`);
  assert.ok(everyoneFree(W, crew, home), 'everyone can still walk home');
});

test('a shallow pit gets filled level with the ground', () => {
  const marks = [];
  for (let dz = 3; dz <= 5; dz++) for (let dx = 3; dx <= 5; dx++) marks.push([dx, 10, dz, 'stone']);
  // dig the pit first: the marks are its cells
  const { W, home, built } = buildSim({ stone: 9 }, [], 0);
  const N = W.N;
  for (const [dx, y, dz] of marks) C.dig(W, home[0] + dx, y, home[2] + dz);
  W.items.length = 0;
  W.itemAt.clear();
  for (const slot of W.slots.values()) slot.items.length = 0;
  for (let k = 0; k < 9; k++) C.addItem(W, 'stone', home[0] - 3, 11, home[2] - 3 - Math.floor(k / 5));
  for (const [dx, y, dz] of marks) C.markBuild(W, home[0] + dx + N * (home[2] + dz + N * y), 'stone');
  assert.equal(built, 0);
  const crew = C.createCrew(W, { rand: C.mulberry(5) });
  let time = 0;
  while (W.build.size && time < 300) {
    time += 0.05;
    crew.update(0.05, time * 1000);
  }
  assert.equal(W.build.size, 0, `filled in ${time.toFixed(0)} s`);
  for (const [dx, , dz] of marks) assert.equal(W.hm[home[0] + dx + N * (home[2] + dz)], 10, 'level with the ground');
});

test('with nothing to build with, nobody fetches anything and the crew backs off', () => {
  const marks = [[3, 11, 3, 'logs'], [4, 11, 3, 'logs']];
  const { W, crew, built } = buildSim({ stone: 5 }, marks, 60);
  assert.equal(built, 0);
  assert.ok(crew.cits.every((person) => !person.carry && person.job?.type !== 'pick'), 'nobody carrying or fetching');
  assert.ok(crew.cits.every((person) => person.miss >= 3), 'searches backed off');
  assert.equal(W.items.filter((item) => item.pile).length, 5, 'the stone stays on the stockpile');
});

test('someone idling on top of a wall comes down soon, so the wall can be finished', () => {
  for (let seed = 1; seed <= 8; seed++) {
    // a wall two high, finished but for the top of its end block, with someone standing on top of it
    const W = flatWorld(40);
    const N = W.N;
    C.label(W);
    const crew = C.createCrew(W, { rand: C.mulberry(seed) });
    const [hx, , hz] = crew.cits[0].c;
    const wallZ = hz + 4;
    for (let x = hx; x <= hx + 5; x++) for (const y of [11, 12]) if (!(x === hx + 5 && y === 12)) C.place(W, x, y, wallZ, C.BRICK);
    C.markBuild(W, hx + 5 + N * (wallZ + N * 12), 'stone');
    C.addItem(W, 'stone', hx - 2, 11, hz - 2);
    const climber = crew.cits[1];
    Object.assign(climber, { c: [hx + 1, 13, wallZ], px: hx + 1.5, py: 13, pz: wallZ + 0.5 });
    let time = 0;
    while (W.build.size && time < 30) {
      time += 0.05;
      crew.update(0.05, time * 1000);
    }
    assert.equal(W.build.size, 0, `seed ${seed}: the wall got finished within 30 s`);
    assert.ok(everyoneFree(W, crew, crew.cits[0].c), `seed ${seed}: nobody is stuck on it`);
  }
});

test('a block can attach to the side of another, with nothing under it, but not by a corner alone', () => {
  const W = flatWorld();
  const N = W.N;
  const at = (x, y, z) => x + N * (z + N * y);
  // a pillar three high at (10, 11..13, 10)
  for (const y of [11, 12, 13]) W.vox[at(10, y, 10)] = C.STONE;
  assert.ok(C.buildable(W, 11, 13, 10), 'against the side of the pillar, high in the air');
  assert.ok(C.buildable(W, 10, 13, 9), 'any of its four sides');
  assert.ok(!C.buildable(W, 11, 13, 11), 'touching only by an edge');
  assert.ok(!C.buildable(W, 10, 15, 10), 'above the pillar with a gap');
  C.setDes(W, at(10, 13, 10), true);
  assert.ok(!C.buildable(W, 11, 13, 10), 'a block about to be dug holds nothing up');
  // and a ledge grows outward one block at a time
  C.setDes(W, at(10, 13, 10), false);
  assert.ok(C.place(W, 11, 13, 10, C.BRICK));
  assert.ok(C.buildable(W, 12, 13, 10), 'attached to the block just built');
});

test('the crew builds a staircase of steps against a cliff, and people can then climb it', () => {
  // a cliff four blocks high along z = wallZ, steps marked in front of it, each one higher, each against the cliff
  const W = flatWorld(40);
  const N = W.N;
  C.label(W);
  const crew = C.createCrew(W, { rand: C.mulberry(4) });
  const [hx, , hz] = crew.cits[0].c;
  const wallZ = hz + 5;
  for (let x = 0; x < N; x++) for (let z = wallZ; z < N; z++) for (let y = 11; y <= 14; y++) W.vox[x + N * (z + N * y)] = C.STONE;
  for (let x = 0; x < N; x++) for (let z = wallZ; z < N; z++) W.hm[x + N * z] = 14;
  const plateau = [hx, 15, wallZ + 2];
  const isPlateau = (x, y, z) => x === plateau[0] && y === plateau[1] && z === plateau[2];
  assert.equal(C.search(W, crew.cits[0].c, isPlateau, plateau), null, 'the top is out of reach to begin with');
  for (let step = 1; step <= 4; step++) C.markBuild(W, hx + step + N * (wallZ - 1 + N * (10 + step)), 'stone');
  for (let k = 0; k < 5; k++) C.addItem(W, 'stone', hx - 3, 11, hz - 3);
  let time = 0;
  while (W.build.size && time < 300) {
    time += 0.05;
    crew.update(0.05, time * 1000);
  }
  assert.equal(W.build.size, 0, `all four steps built in ${time.toFixed(0)} s`);
  assert.ok(C.search(W, crew.cits[0].c, isPlateau, plateau), 'the top of the cliff can be reached by the stairs');
});

/** A 7x7 ring of stone wall two high (x and z from 5 to 11) on a flat world, with a one-cell gap at (8, 11..12, 5). */
function walledYard() {
  const W = flatWorld(32);
  const N = W.N;
  for (let k = 5; k <= 11; k++) {
    for (const y of [11, 12]) {
      for (const [x, z] of [[k, 5], [k, 11], [5, k], [11, k]]) if (!(x === 8 && z === 5)) W.vox[x + N * (z + N * y)] = C.STONE;
    }
  }
  return W;
}

test('a door can be walked through and lets light pass; a window can be neither walked through nor stood on', () => {
  const W = walledYard();
  const N = W.N;
  C.skyTable(W);
  const inside = [8, 11, 8];
  const outside = [8, 11, 2];
  const isInside = (x, y, z) => x === inside[0] && y === inside[1] && z === inside[2];
  assert.ok(C.place(W, 8, 11, 5, C.DOOR), 'a door in the gap');
  assert.ok(W.decor.has(8 + N * (5 + N * 11)));
  assert.ok(C.search(W, outside, isInside, inside), 'in through the door');
  const kept = W.skyT.slice();
  C.skyTable(W);
  assert.deepEqual(kept, W.skyT, 'a door is not solid for the sky light');
  const meshed = C.mesh(W, C.H - 1, 0, 0, N, N);
  assert.ok(meshed.faces > 0);
  // the door is drawn as a model: the mesher makes the gap's faces, not a cube in it
  C.dig(W, 8, 11, 5);
  assert.ok(!W.decor.has(8 + N * (5 + N * 11)), 'digging removes it');
  assert.equal(C.mesh(W, C.H - 1, 0, 0, N, N).faces, meshed.faces, 'the same faces with the door or without');
  assert.ok(C.place(W, 8, 11, 5, C.WINDOW));
  assert.equal(C.search(W, outside, isInside, inside), null, 'no way in through a window');
  assert.ok(!C.standable(W, 8, 12, 5), 'nobody stands on a window');
  assert.ok(!C.buildable(W, 8, 12, 5, C.DOOR), 'a door needs a floor, and a window is not one');
});

test('the crew fits a door into the gap of a walled yard, without material, and the yard stays reachable', () => {
  const W = walledYard();
  const N = W.N;
  C.label(W);
  const crew = C.createCrew(W, { rand: C.mulberry(6) });
  C.markBuild(W, 8 + N * (5 + N * 11), 'door');
  C.markBuild(W, 8 + N * (5 + N * 12), 'stone'); // and a lintel over it, with no stone anywhere: it waits
  let time = 0;
  while (W.vox[8 + N * (5 + N * 11)] !== C.DOOR && time < 120) {
    time += 0.05;
    crew.update(0.05, time * 1000);
  }
  assert.equal(W.vox[8 + N * (5 + N * 11)], C.DOOR, `fitted in ${time.toFixed(0)} s`);
  assert.equal(W.items.length, 0, 'nothing used up, nothing made');
  const inside = [8, 11, 8];
  const isInside = (x, y, z) => x === inside[0] && y === inside[1] && z === inside[2];
  assert.ok(crew.cits.every((person) => C.search(W, person.c, isInside, inside)), 'everyone can get into the yard');
});

test('a window that would shut someone in is not fitted', () => {
  const W = walledYard();
  const N = W.N;
  const gap = [8, 11, 5];
  const someoneInside = new Set([8 + N * (8 + N * 11)]);
  assert.ok(!C.safeBuild(W, [8, 11, 4], gap, C.WINDOW, someoneInside), 'it would close the only way out');
  assert.ok(C.safeBuild(W, [8, 11, 4], gap, C.DOOR, someoneInside), 'a door is fine: it can be walked through');
});
