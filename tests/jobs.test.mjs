// Headless simulations of the crew, running the game's own crew loop. These are the scenarios that caught real bugs
// during development: a digger trapping himself, two safe digs racing into an unsafe pair, pinnacles blocking the
// work below them, and idle people standing on the last block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, makeWorld } from './core.mjs';

const C = loadCore();

test('every path step is a legal move', () => {
  const { W, home } = makeWorld(C, 'lake7');
  // collect reachable cells by flooding from home (a search whose goal never matches)
  const reachable = [];
  C.search(W, home, (x, y, z) => {
    reachable.push([x, y, z]);
    return false;
  }, null, 20000);
  for (let k = 0; k < 25; k++) {
    const target = reachable[(k * 7919) % reachable.length];
    const isTarget = (x, y, z) => x === target[0] && y === target[1] && z === target[2];
    const result = C.search(W, home, isTarget, target);
    assert.ok(result, 'reachable cells have a path');
    let previous = home;
    for (const step of result.path) {
      assert.equal(Math.max(Math.abs(step[0] - previous[0]), Math.abs(step[2] - previous[2])), 1, 'one cell sideways per step');
      assert.ok(Math.abs(step[1] - previous[1]) <= 1, 'climb or drop at most one block');
      assert.ok(C.walkable(W, ...step));
      previous = step;
    }
  }
});

test('a search run inside another search goal test leaves the outer search intact', () => {
  // search() reuses its tables between calls, one set per nesting level; the work search nests (safeDig)
  const { W, home } = makeWorld(C, 'lake7');
  const flood = (limit) => {
    const cells = [];
    C.search(W, home, (x, y, z) => {
      cells.push(`${x},${y},${z}`);
      return false;
    }, null, limit);
    return cells;
  };
  const plain = flood(30000);
  let innerSearches = 0;
  const nested = [];
  C.search(W, home, (x, y, z) => {
    nested.push(`${x},${y},${z}`);
    // every few cells, flood a little from here, as the dig safety check does
    if (nested.length % 50 === 0) {
      C.search(W, [x, y, z], () => false, null, 300);
      innerSearches++;
    }
    return false;
  }, null, 30000);
  assert.ok(innerSearches > 10);
  assert.deepEqual(nested, plain, 'the outer flood visits the same cells in the same order');
  assert.ok(plain.length > 4096, 'big enough that the tables had to grow');
  assert.deepEqual(flood(30000), plain, 'and a later search starts clean');
});

test('the reach flood, done in slices, reaches exactly the cells a full search does', () => {
  const { W, home } = makeWorld(C, 'lake7');
  const N = W.N;
  const bySearch = new Set();
  C.search(W, home, (x, y, z) => {
    bySearch.add(x + N * (z + N * y));
    return false;
  }, null, 250000);
  C.startReachFlood(W, [home, home]);
  let slices = 1;
  while (!C.continueReachFlood(W, 500)) slices++;
  assert.ok(slices > 10, 'it took many slices');
  assert.equal(W.reachFlood, null);
  assert.deepEqual([...W.reach].sort(), [...bySearch].sort());
});

/** A flat stone world of size N, ground at height 10 (people stand at 11), with no trees or bushes. */
function flatJobWorld(N) {
  const vox = new Uint8Array(N * N * C.H);
  for (let i = 0; i < N * N; i++) for (let y = 0; y <= 10; y++) vox[i + N * N * y] = y ? C.STONE : C.BEDROCK;
  const W = { N, vox, hm: new Int16Array(N * N).fill(10), tgrid: new Uint16Array(N * N), trees: [], bushes: [], sea: 1 };
  C.initWorldState(W);
  return W;
}

test('the work search stops as soon as every open block is judged unsafe, with the same answer', () => {
  // a 3x3 pit two deep whose only way out is one step block: digging the step would strand anyone in the pit
  const N = 32;
  const W = flatJobWorld(N);
  const cellIndex = (x, y, z) => x + N * (z + N * y);
  for (let z = 10; z <= 12; z++) for (let x = 10; x <= 12; x++) for (let y = 9; y <= 10; y++) W.vox[cellIndex(x, y, z)] = C.AIR;
  const step = cellIndex(11, 9, 12);
  W.vox[step] = C.STONE;
  C.setDes(W, step, true);
  W.now = 1000;
  const start = [11, 11, 16];
  assert.ok(C.anyWorkFor(W, 0), 'the step counts as open work until it is judged');

  const goal = C.workGoal(W, 0, new Set(), null);
  let cellsTried = 0;
  const counted = (x, y, z) => {
    cellsTried++;
    return goal(x, y, z);
  };
  assert.equal(C.search(W, start, counted), null, 'no work found');
  assert.ok(C.isBad(W, step), 'the step was judged unsafe');
  assert.ok(cellsTried < 100, `stopped early, after ${cellsTried} cells (about ${N * N} reachable)`);
  assert.ok(!C.anyWorkFor(W, 0), 'and now nobody looks for work until the judgement expires');

  // without the early stop the search floods everything and finds nothing either
  W.bad.clear();
  const fullGoal = C.workGoal(W, 0, new Set(), null);
  const neverGiveUp = (x, y, z) => {
    const result = fullGoal(x, y, z);
    return result === C.GIVE_UP ? null : result;
  };
  assert.equal(C.search(W, start, neverGiveUp), null);
});

/**
 * Runs the real crew loop (sim/crew.js) on a marked area, stepped at the game's frame time with seeded randomness.
 * Marking (and the strips per person) copies what the Dig and Flatten tools do in ui/tools.js.
 * Returns { total marked, dug, per (blocks dug by each person), back (everyone can still walk home), t (seconds) }.
 */
function crewSim(seed, mode, width, length, depth) {
  const { W, home } = makeWorld(C, seed);
  const N = W.N;
  const cellIndex = (x, y, z) => x + N * (z + N * y);
  const x0 = home[0] + 2;
  const z0 = home[2] + 2;
  const x1 = x0 + width - 1;
  const z1 = z0 + length - 1;
  const markIfMinable = (x, y, z) => {
    const cell = cellIndex(x, y, z);
    if (C.minable(W.vox[cell])) C.setDes(W, cell, true);
  };

  if (mode === 'flatten') {
    // clear everything above the lowest surface in the area
    let lowest = 1e9;
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) lowest = Math.min(lowest, W.hm[x + N * z]);
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) for (let y = lowest + 1; y < C.H; y++) markIfMinable(x, y, z);
    }
  } else {
    // dig `depth` down, keeping a staircase along the first row
    const steps = new Map();
    for (let step = 1; step <= Math.min(depth - 1, width - 1); step++) steps.set(x0 + step - 1 + N * z0, step);
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        let top = C.H - 1;
        while (top > 0 && !C.OP[W.vox[cellIndex(x, top, z)]]) top--;
        const columnDepth = steps.get(x + N * z) || depth;
        for (let y = top; y > top - columnDepth && y > 0; y--) markIfMinable(x, y, z);
      }
    }
  }
  // split into strips along x, one per person
  const strips = Math.min(4, Math.max(1, Math.floor((width * length) / 20)));
  for (const cell of W.desSet) {
    const x = (cell % (N * N)) % N;
    W.part.set(cell, 8 + Math.min(strips - 1, Math.floor(((x - x0) * strips) / width)));
  }

  const total = W.desSet.size;
  const dugBy = [0, 0, 0, 0];
  const crew = C.createCrew(W, { rand: C.mulberry(1), dug: (block, person) => dugBy[person.id]++ });
  const FRAME_SECONDS = 0.05;
  let seconds = 0;
  let left = total;
  let lastProgress = 0;
  while (W.desSet.size && seconds < 3000) {
    seconds += FRAME_SECONDS;
    crew.update(FRAME_SECONDS, seconds * 1000);
    if (W.desSet.size !== left) {
      left = W.desSet.size;
      lastProgress = seconds;
    } else if (seconds - lastProgress > 60) {
      break; // a game minute without progress: what's left is being kept as steps
    }
  }
  const isHome = (x, y, z) => x === home[0] && y === home[1] && z === home[2];
  const back = crew.cits.every((person) => C.search(W, person.c, isHome, home));
  return { total, dug: total - W.desSet.size, per: dugBy, back, t: seconds };
}

const CREW_SCENARIOS = [
  // seed, mode, width, length, depth, share that must get dug
  ['abc', 'flatten', 12, 10, 0, 0.97],
  ['peak', 'flatten', 16, 12, 0, 0.97],
  ['abc', 'dig', 8, 6, 5, 0.95],
  ['q9', 'dig', 10, 10, 4, 0.95],
];
for (const [seed, mode, width, length, depth, minimumShare] of CREW_SCENARIOS) {
  test(`crew ${mode} ${width}x${length} on "${seed}": nearly all dug, nobody stranded, work shared`, () => {
    const result = crewSim(seed, mode, width, length, depth);
    assert.ok(result.dug / result.total >= minimumShare, `dug ${result.dug}/${result.total} in ${result.t.toFixed(0)} s`);
    assert.ok(result.back, 'every worker can still walk home');
    assert.ok(Math.min(...result.per) >= (result.dug / 4) * 0.6, `even split: ${result.per.join('/')}`);
  });
}

test('stockpiles: one item type per tile, never over the cap, partly filled tiles first', () => {
  const { W, home } = makeWorld(C, 'abc', { params: { mtn: 0.5 } });
  const N = W.N;
  const cellIndex = (x, y, z) => x + N * (z + N * y);
  // four stockpile tiles near home
  let tiles = 0;
  for (let z = home[2] - 3; z <= home[2] + 3 && tiles < 4; z++) {
    for (let x = home[0] - 3; x <= home[0] + 3 && tiles < 4; x++) {
      const y = W.hm[x + N * z] + 1;
      if (!C.standable(W, x, y, z)) continue;
      W.slots.set(cellIndex(x, y, z), C.newSlot());
      tiles++;
    }
  }
  // more items than fit, of several types
  const types = [...Array(7).fill('logs'), ...Array(9).fill('stone'), ...Array(4).fill('coal'), ...Array(2).fill('gold')];
  types.forEach((type, i) => {
    const x = home[0] + 6 + (i % 5);
    const z = home[2] + ((i / 5) | 0);
    C.addItem(W, type, x, W.hm[x + N * z] + 1, z);
  });

  // haul like the crew does: nearest storable item, then the best tile for it
  let position = home.slice();
  for (let k = 0; k < 100; k++) {
    const storable = C.roomFor(W);
    if (storable && !storable.size) break;
    const toItem = C.search(W, position, C.itemGoal(W, 1e15, storable));
    if (!toItem) break;
    const item = toItem.res.it;
    C.unplace(W, item);
    position = toItem.end;
    const toTile = C.search(W, position, C.slotGoal(W, item.type, true)) || C.search(W, position, C.slotGoal(W, item.type, false));
    if (!toTile) {
      C.placeAt(W, item);
      break;
    }
    position = toTile.end;
    Object.assign(item, { x: position[0], y: position[1], z: position[2] });
    C.placeAt(W, item);
  }

  for (const slot of W.slots.values()) {
    if (!slot.items.length) continue;
    const type = C.slotType(slot);
    assert.ok(slot.items.every((item) => item.type === type), 'single type per tile');
    assert.ok(slot.items.length <= C.CAP[type], 'within cap');
  }
  const counts = [...W.slots.values()].map((slot) => slot.items.length).filter(Boolean);
  const partlyFilled = counts.filter((count) => count < C.CAP.stone && count < C.CAP.logs).length;
  assert.ok(partlyFilled <= 2, 'tiles get filled before new ones are started');
});
