// Swimming: people cross the top layer of water (slower, and only when a bridge isn't much shorter), can't drown,
// and never work, pick things up or build stockpiles from the water.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from './core.mjs';

const C = loadCore();
// Flat ground up to y=10, with a one-wide channel of water along x=8.
const N = 16;
const TOP = 10;
const CHANNEL_X = 8;
const cellIndex = (x, y, z) => x + N * (z + N * y);

/** The channel world. `bridges` lists z rows where the channel is filled with dirt instead of water. */
function channelWorld(bridges = []) {
  const vox = new Uint8Array(N * N * C.H);
  const hm = new Int16Array(N * N);
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      for (let y = 0; y < TOP; y++) vox[cellIndex(x, y, z)] = y ? C.STONE : C.BEDROCK;
      const isWater = x === CHANNEL_X && !bridges.includes(z);
      vox[cellIndex(x, TOP, z)] = isWater ? C.WATER : C.DIRT;
      hm[x + N * z] = isWater ? TOP - 1 : TOP;
    }
  }
  const W = { vox, hm, N, sea: TOP, trees: [], tgrid: new Int32Array(N * N), bushes: [], logs: [], maxY: TOP + 4, seed: 1 };
  C.initWorldState(W);
  C.label(W);
  return W;
}

const route = (W, from, to) => C.search(W, from, (x, y, z) => x === to[0] && y === to[1] && z === to[2], to);
/** How many steps of a path are in the channel. */
const stepsSwum = (path) => path.filter(([x]) => x === CHANNEL_X).length;
const WEST_BANK = 5;
const EAST_BANK = 11;
const ON_TOP = TOP + 1;

test('the top of the water is swimmable but not standable, so no stockpiles or work from it', () => {
  const W = channelWorld();
  assert.ok(C.swimmable(W, CHANNEL_X, ON_TOP, 5) && C.walkable(W, CHANNEL_X, ON_TOP, 5));
  assert.ok(!C.standable(W, CHANNEL_X, ON_TOP, 5), 'not standable: tools that need ground (stockpiles) refuse it');
  assert.ok(!C.swimmable(W, CHANNEL_X, TOP, 5), 'the water block itself is not a place to be');
  assert.ok(!C.swimmable(W, CHANNEL_X - 1, ON_TOP, 5), 'dry land is walked, not swum');
});

test('with no bridge, the only way across is swimming, one legal step at a time', () => {
  const W = channelWorld();
  const start = [WEST_BANK, ON_TOP, 8];
  const result = route(W, start, [EAST_BANK, ON_TOP, 8]);
  assert.ok(result, 'a path across exists');
  assert.ok(stepsSwum(result.path) >= 1, 'it swims the channel');
  let previous = start;
  for (const step of result.path) {
    assert.ok(C.walkable(W, ...step), `${step} is standable or swimmable`);
    const oneStep = Math.abs(step[0] - previous[0]) <= 1 && Math.abs(step[2] - previous[2]) <= 1 && Math.abs(step[1] - previous[1]) <= 1;
    assert.ok(oneStep, `${previous} -> ${step} is one step`);
    previous = step;
  }
});

test('a nearby bridge beats swimming, a far one does not', () => {
  const nearBridge = route(channelWorld([9]), [WEST_BANK, ON_TOP, 8], [EAST_BANK, ON_TOP, 8]);
  assert.equal(stepsSwum(nearBridge.path.filter(([, , z]) => z !== 9)), 0, 'walks over the bridge one row away');
  const farBridge = route(channelWorld([15]), [WEST_BANK, ON_TOP, 2], [EAST_BANK, ON_TOP, 2]);
  assert.ok(stepsSwum(farBridge.path) >= 1, 'swims rather than walk to a bridge 13 rows away');
});

test('nobody digs or picks things up while swimming', () => {
  const W = channelWorld();
  const bankBlock = cellIndex(CHANNEL_X + 1, TOP, 5);
  C.setDes(W, bankBlock, true);
  W.force = new Set([bankBlock]);
  assert.equal(C.workGoal(W, 0, new Set())(CHANNEL_X, ON_TOP, 5), null, 'not from the water');
  assert.ok(C.workGoal(W, 0, new Set())(CHANNEL_X + 2, ON_TOP, 5), 'but from the bank on the other side');
  C.setDes(W, bankBlock, false);
  C.addItem(W, 'stone', CHANNEL_X + 1, ON_TOP, 5);
  assert.equal(C.itemGoal(W, 0)(CHANNEL_X, ON_TOP, 5), null, 'not from the water');
  assert.ok(C.itemGoal(W, 0)(CHANNEL_X + 2, ON_TOP, 5), 'but from the bank');
});

test('someone ordered across the water swims it, floats while in it, and climbs out', () => {
  const W = channelWorld();
  const destination = [EAST_BANK, ON_TOP, 8];
  const saved = { id: 0, name: 'Ada', look: {}, c: [WEST_BANK, ON_TOP, 8], face: 0, moves: [destination], carry: null };
  const crew = C.createCrew(W, { rand: C.mulberry(1) }, [saved]);
  const swimmer = crew.cits[0];
  let seconds = 0;
  let deepest = 0;
  while (seconds < 20 && swimmer.c.join() !== destination.join()) {
    seconds += 0.05;
    crew.update(0.05, seconds * 1000);
    deepest = Math.max(deepest, swimmer.sink);
  }
  assert.deepEqual(swimmer.c, destination, 'arrived on the far bank');
  assert.equal(deepest, 1, 'was fully afloat on the way');
  assert.equal(swimmer.sink, 0, 'back on land, standing at full height');
});

test('with swimming switched off (Debug sheet), paths stay on land', () => {
  C.setSwim(false);
  try {
    const W = channelWorld();
    assert.ok(!C.swimmable(W, CHANNEL_X, ON_TOP, 5) && !C.walkable(W, CHANNEL_X, ON_TOP, 5), 'water is no longer walkable');
    assert.equal(route(W, [WEST_BANK, ON_TOP, 8], [EAST_BANK, ON_TOP, 8]), null, 'no way across without a bridge');
    const bridged = channelWorld([15]);
    const result = route(bridged, [WEST_BANK, ON_TOP, 2], [EAST_BANK, ON_TOP, 2]);
    assert.ok(result && result.path.every((step) => C.standable(bridged, ...step)), 'the long way round over the bridge, all on land');
  } finally {
    C.setSwim(true);
  }
  assert.ok(C.canSwim(), 'switched back on');
});
