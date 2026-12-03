// Swimming: people cross the top layer of water (slower, and only when a bridge isn't much shorter), can't drown,
// and never work, pick things up or build stockpiles from the water.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from './core.mjs';

const C = loadCore();
const N = 16, TOP = 10, CH = 8; // flat ground up to y=10, with a one-wide channel of water at x=8
const K = (x, y, z) => x + N * (z + N * y);

// bridges: z rows where the channel is filled with dirt instead of water
function channelWorld(bridges = []) {
  const vox = new Uint8Array(N * N * C.H), hm = new Int16Array(N * N);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    for (let y = 0; y < TOP; y++) vox[K(x, y, z)] = y ? C.STONE : C.BEDROCK;
    vox[K(x, TOP, z)] = x === CH && !bridges.includes(z) ? C.WATER : C.DIRT;
    hm[x + N * z] = x === CH && !bridges.includes(z) ? TOP - 1 : TOP;
  }
  const W = { vox, hm, N, sea: TOP, trees: [], tgrid: new Int32Array(N * N), bushes: [], logs: [], maxY: TOP + 4, seed: 1 };
  C.initWorldState(W); C.label(W);
  return W;
}
const route = (W, a, b) => C.search(W, a, (x, y, z) => x === b[0] && y === b[1] && z === b[2], b);
const swum = path => path.filter(([x]) => x === CH).length;

test('the top of the water is swimmable but not standable, so no stockpiles or work from it', () => {
  const W = channelWorld();
  assert.ok(C.swimmable(W, CH, TOP + 1, 5) && C.walkable(W, CH, TOP + 1, 5));
  assert.ok(!C.standable(W, CH, TOP + 1, 5), 'not standable: tools that need ground (stockpiles) refuse it');
  assert.ok(!C.swimmable(W, CH, TOP, 5), 'the water block itself is not a place to be');
  assert.ok(!C.swimmable(W, CH - 1, TOP + 1, 5), 'dry land is walked, not swum');
});

test('with no bridge, the only way across is swimming, one legal step at a time', () => {
  const W = channelWorld(), r = route(W, [5, TOP + 1, 8], [11, TOP + 1, 8]);
  assert.ok(r, 'a path across exists');
  assert.ok(swum(r.path) >= 1, 'it swims the channel');
  let p = [5, TOP + 1, 8];
  for (const q of r.path) {
    assert.ok(C.walkable(W, ...q), `${q} is standable or swimmable`);
    assert.ok(Math.abs(q[0] - p[0]) <= 1 && Math.abs(q[2] - p[2]) <= 1 && Math.abs(q[1] - p[1]) <= 1, `${p} -> ${q} is one step`);
    p = q;
  }
});

test('a nearby bridge beats swimming, a far one does not', () => {
  assert.equal(swum(route(channelWorld([9]), [5, TOP + 1, 8], [11, TOP + 1, 8]).path.filter(([x, , z]) => z !== 9)), 0, 'walks over the bridge one row away');
  assert.ok(swum(route(channelWorld([15]), [5, TOP + 1, 2], [11, TOP + 1, 2]).path) >= 1, 'swims rather than walk to a bridge 13 rows away');
});

test('nobody digs or picks things up while swimming', () => {
  const W = channelWorld(), b = K(CH + 1, TOP, 5);
  C.setDes(W, b, true); W.force = new Set([b]);
  assert.equal(C.workGoal(W, 0, new Set())(CH, TOP + 1, 5), null, 'not from the water');
  assert.ok(C.workGoal(W, 0, new Set())(CH + 2, TOP + 1, 5), 'but from the bank on the other side');
  C.setDes(W, b, false);
  C.addItem(W, 'stone', CH + 1, TOP + 1, 5);
  assert.equal(C.itemGoal(W, 0)(CH, TOP + 1, 5), null, 'not from the water');
  assert.ok(C.itemGoal(W, 0)(CH + 2, TOP + 1, 5), 'but from the bank');
});

test('someone ordered across the water swims it, floats while in it, and climbs out', () => {
  const W = channelWorld(), to = [11, TOP + 1, 8];
  const crew = C.createCrew(W, { rand: C.mulberry(1) }, [{ id: 0, name: 'Ada', look: {}, c: [5, TOP + 1, 8], face: 0, moves: [to], carry: null }]);
  const c = crew.cits[0];
  let t = 0, maxSink = 0;
  while (t < 20 && c.c.join() !== to.join()) { t += .05; crew.update(.05, t * 1000); maxSink = Math.max(maxSink, c.sink); }
  assert.deepEqual(c.c, to, 'arrived on the far bank');
  assert.equal(maxSink, 1, 'was fully afloat on the way');
  assert.equal(c.sink, 0, 'back on land, standing at full height');
});

test('with swimming switched off (Debug sheet), paths stay on land', () => {
  C.setSwim(false);
  try {
    const W = channelWorld();
    assert.ok(!C.swimmable(W, CH, TOP + 1, 5) && !C.walkable(W, CH, TOP + 1, 5), 'water is no longer walkable');
    assert.equal(route(W, [5, TOP + 1, 8], [11, TOP + 1, 8]), null, 'no way across without a bridge');
    const r = route(channelWorld([15]), [5, TOP + 1, 2], [11, TOP + 1, 2]);
    assert.ok(r && r.path.every(q => C.standable(channelWorld([15]), ...q)), 'the long way round over the bridge, all on land');
  } finally { C.setSwim(true); }
  assert.ok(C.canSwim(), 'switched back on');
});
