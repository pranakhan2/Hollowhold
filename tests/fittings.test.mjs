// How doors and windows are drawn (src/render/fittings.js): which way they face, and the door swinging open for
// whoever walks through. Drawing state only, but it is plain code with no WebGL, so it can be checked here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectFittings, facing } from '../src/render/fittings.js';
import { loadCore } from './core.mjs';

const C = loadCore();
const DOOR_MODEL = 10;
const WINDOW_MODEL = 11;
const SHUTTER_MODEL = 12;

/** A flat world with a roofed 5x5 room (walls from x and z 4 to 8, level 11 and 12, roof at 13) and a gap at (6, 11, 4). */
function roomWithGap() {
  const N = 16;
  const vox = new Uint8Array(N * N * C.H);
  const cell = (x, y, z) => x + N * (z + N * y);
  for (let i = 0; i < N * N; i++) for (let y = 0; y <= 10; y++) vox[i + N * N * y] = C.STONE;
  const hm = new Int16Array(N * N).fill(10);
  for (let x = 4; x <= 8; x++) {
    for (let z = 4; z <= 8; z++) {
      const edge = x === 4 || x === 8 || z === 4 || z === 8;
      if (edge) for (const y of [11, 12]) vox[cell(x, y, z)] = C.BRICK;
      vox[cell(x, 13, z)] = C.BRICK;
      hm[x + N * z] = 13;
    }
  }
  vox[cell(6, 11, 4)] = C.AIR;
  const W = { N, vox, hm, tgrid: new Uint16Array(N * N), trees: [], bushes: [], sea: 1 };
  C.initWorldState(W);
  return { W, gap: cell(6, 11, 4) };
}

const instancesFor = () => Array.from({ length: 13 }, () => []);
const shownEverywhere = () => true;

test('a door or window lies along its wall, and its outside is the open side', () => {
  const { W } = roomWithGap();
  assert.deepEqual(facing(W, 6, 11, 4), { along: [1, 0], out: [0, -1] }, 'the room is on +z, so outside is -z');
  assert.deepEqual(facing(W, 4, 11, 6).along, [0, 1], 'a fitting in a wall along z');
});

test('a door opens away from someone walking through, and closes after them', () => {
  const { W, gap } = roomWithGap();
  W.vox[gap] = C.DOOR;
  W.decor.add(gap);
  const turnOf = (people, seconds) => {
    const instances = instancesFor();
    collectFittings(W, instances, people, shownEverywhere, seconds);
    assert.equal(instances[DOOR_MODEL].length, 8, 'one door');
    return instances[DOOR_MODEL][4];
  };
  assert.ok(Math.abs(turnOf([], 1)) < 1e-9, 'shut: lying along x');
  // someone coming from outside (-z): the door swings in, to +z, which is a turn of -90 degrees about y
  const visitor = { c: [6, 11, 3], px: 6.5, pz: 3.6 };
  assert.ok(Math.abs(turnOf([visitor], 1) + Math.PI / 2) < 1e-9, 'open, into the room');
  visitor.pz = 5.5; // through, and inside: it stays open the same way while they are close
  assert.ok(Math.abs(turnOf([visitor], 0.1) + Math.PI / 2) < 1e-9);
  assert.ok(Math.abs(turnOf([], 1)) < 1e-9, 'and shuts once they are gone');
});

test('a window has a frame and two shutters, which fold flat against the outside wall when open', () => {
  const { W, gap } = roomWithGap();
  W.vox[gap] = C.WINDOW;
  W.decor.add(gap);
  const draw = () => {
    const instances = instancesFor();
    collectFittings(W, instances, [], shownEverywhere, 1);
    return instances;
  };
  let instances = draw();
  assert.equal(instances[WINDOW_MODEL].length, 8);
  assert.equal(instances[SHUTTER_MODEL].length, 16, 'two shutters');
  const shutterTurns = () => [instances[SHUTTER_MODEL][4], instances[SHUTTER_MODEL][12]];
  // open: each points away from the middle along the wall (-x for the one at the low end, +x for the other)
  const [lowEnd, highEnd] = shutterTurns();
  assert.ok(Math.abs(Math.cos(lowEnd) + 1) < 1e-9 && Math.abs(Math.cos(highEnd) - 1) < 1e-9);
  assert.ok(instances[SHUTTER_MODEL][2] < 4, 'hinged on the outside face');
  W.shut.add(gap);
  instances = draw();
  const [lowShut, highShut] = shutterTurns();
  assert.ok(Math.abs(Math.cos(lowShut) - 1) < 1e-9 && Math.abs(Math.cos(highShut) + 1) < 1e-9, 'closed: each covers half the opening');
});
