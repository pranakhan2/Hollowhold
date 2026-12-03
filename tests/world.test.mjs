// World generation, meshing, the item catalogue, the shader's noise cube, water foam data and sky light.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, makeWorld } from './core.mjs';

const C = loadCore();
const DEFAULTS = { mtn: 0.2, sea: 25, forest: 0.4, rivers: 0.7 };

/** A flat world of stone on bedrock up to height 10, for building small test scenes in. */
function flatStoneWorld(N) {
  const vox = new Uint8Array(N * N * C.H);
  for (let i = 0; i < N * N; i++) for (let y = 0; y <= 10; y++) vox[i + N * N * y] = y ? C.STONE : C.BEDROCK;
  return { vox, N, hm: new Int16Array(N * N).fill(10), maxY: 14 };
}

/**
 * Every water top face of a mesh buffer as a Map from "x,z" (its lowest corner) to `readFace(firstVertex)`.
 */
function waterTops(buffer, readFace) {
  const faces = new Map();
  for (let vertex = 0; vertex < buffer.nv; vertex += 4) {
    if (buffer.n[vertex * 4 + 1] <= 0) continue; // not facing up
    const xs = [0, 1, 2, 3].map((k) => buffer.p[(vertex + k) * 3]);
    const zs = [0, 1, 2, 3].map((k) => buffer.p[(vertex + k) * 3 + 2]);
    faces.set(`${Math.min(...xs)},${Math.min(...zs)}`, readFace(vertex));
  }
  return faces;
}

test('the same seed always builds the same world', () => {
  const first = C.generate('repeatable', 96, DEFAULTS);
  const second = C.generate('repeatable', 96, DEFAULTS);
  assert.deepEqual(first.hm, second.hm);
  assert.equal(first.trees.length, second.trees.length);
  assert.equal(first.bushes.length, second.bushes.length);
});

test('default settings give land, trees and berry bushes', () => {
  for (const seed of ['abc', 'lake7', '123']) {
    const W = C.generate(seed, 128, DEFAULTS);
    let land = 0;
    for (const height of W.hm) if (height >= W.sea) land++;
    assert.ok(land / W.hm.length > 0.5, `${seed}: mostly land`);
    assert.ok(W.trees.length > 50, `${seed}: has trees`);
    assert.ok(W.bushes.length > 10, `${seed}: has bushes`);
    for (const height of W.hm) assert.ok(height >= 4 && height < C.H - 10, 'heights stay inside the world');
  }
});

test('meshing a chunk produces sane triangles', () => {
  const { W } = makeWorld(C, 'abc');
  const meshed = C.mesh(W, C.H - 1, 0, 0, 16, 16);
  assert.ok(meshed.faces > 100);
  for (const buffer of [meshed.O, meshed.Wt]) {
    for (let i = 0; i < buffer.ni; i++) assert.ok(buffer.i[i] < buffer.nv, 'index in range');
  }
});

test('item catalogue: leaves inherit from their categories', () => {
  assert.equal(C.ITEMS.berries.edible, true);
  assert.equal(C.ITEMS.berries.nutrition, 2, 'leaf overrides category value');
  assert.equal(C.ITEMS.berries.spoils, 600, 'inherited from Fruit');
  assert.deepEqual(C.ITEMS.berries.path, ['food', 'plant', 'fruit', 'berries']);
  assert.ok(C.isA('berries', 'food') && !C.isA('logs', 'food'));
  assert.equal(C.CAP.logs, 3);
  assert.equal(C.CAP.stone, 5);
  assert.equal(C.CAP.berries, 4);
});

test('every terrain face carries its material for the shader; grass and snow sides count as dirt and stone', () => {
  const { W } = makeWorld(C, 'abc');
  const buffer = C.mesh(W, C.H - 1, 0, 0, 32, 32).O;
  const seen = new Set();
  for (let vertex = 0; vertex < buffer.nv; vertex += 4) {
    const material = buffer.n[vertex * 4 + 3];
    const facesUp = buffer.n[vertex * 4 + 1] > 0;
    for (let k = 1; k < 4; k++) assert.equal(buffer.n[(vertex + k) * 4 + 3], material, 'one material per face');
    assert.ok(C.OP[material], `material ${material} is a solid block`);
    if (!facesUp) assert.ok(material !== C.GRASS && material !== C.SNOW, 'grass and snow only on top faces');
    seen.add(material);
  }
  assert.ok(seen.has(C.GRASS) && seen.has(C.DIRT), 'a surface chunk shows grass tops and dirt sides');
});

test('the shader noise cube is centred and wraps without a seam', async () => {
  const { noiseVolume } = await import('../src/world/noise.js');
  const SIZE = 32;
  const volume = noiseVolume(SIZE, C.mulberry(7));
  const at = (x, y, z) => volume[x + SIZE * (y + SIZE * z)];
  let sum = 0;
  for (const value of volume) sum += value;
  assert.ok(Math.abs(sum / volume.length - 128) < 2, 'centred on 128');
  // the step across the wrap (x = 31 to 0) must be no bigger than steps inside the cube
  let insideSteps = 0;
  let wrapSteps = 0;
  for (let z = 0; z < SIZE; z++) {
    for (let y = 0; y < SIZE; y++) {
      wrapSteps += Math.abs(at(0, y, z) - at(SIZE - 1, y, z));
      insideSteps += Math.abs(at(16, y, z) - at(15, y, z));
    }
  }
  const perCell = (total) => (total / SIZE / SIZE).toFixed(1);
  assert.ok(wrapSteps < insideSteps * 1.3, `wrap step ${perCell(wrapSteps)} vs inside ${perCell(insideSteps)}`);
});

test('water surfaces mark which sides touch the shore, for the foam', () => {
  // a 5x5 pond in flat ground: the middle tile has no shore, edge tiles have their outer side, corners their corner
  const N = 16;
  const W = flatStoneWorld(N);
  for (let z = 5; z < 10; z++) for (let x = 5; x < 10; x++) W.vox[x + N * (z + N * 10)] = C.WATER;
  const water = C.mesh(W, C.H - 1, 0, 0, N, N).Wt;
  const shore = waterTops(water, (vertex) => water.c[vertex * 4 + 3]);
  assert.equal(shore.size, 25, 'one top face per water tile');
  assert.equal(shore.get('7,7'), 0, 'the middle is open water');
  assert.equal(shore.get('9,7'), 1 | 16 | 64, '+x side and its two corners touch land');
  assert.equal(shore.get('5,5'), 2 | 8 | 32 | 64 | 128, 'the -x-z corner tile touches land on two sides');
});

test('water surfaces say how open the water is, so foam stays thin on narrow rivers', () => {
  // a one-wide river along x=4 and a 7x7 lake, in flat stone
  const N = 24;
  const W = flatStoneWorld(N);
  for (let z = 2; z < 22; z++) W.vox[4 + N * (z + N * 10)] = C.WATER;
  for (let z = 10; z < 17; z++) for (let x = 12; x < 19; x++) W.vox[x + N * (z + N * 10)] = C.WATER;
  const water = C.mesh(W, C.H - 1, 0, 0, N, N).Wt;
  const openness = waterTops(water, (vertex) => water.n[vertex * 4 + 3]);
  assert.equal(openness.get('4,12'), 20, 'a one-wide river: 5 of 25');
  assert.equal(openness.get('15,13'), 100, 'the middle of the lake: all water');
  assert.equal(openness.get('12,13'), 60, 'a straight lake shore: 15 of 25');
});

test('sky light: open ground is lit, a tunnel is darker, its ceiling darkest; digging keeps the table exact', () => {
  const { W, home } = makeWorld(C, 'abc');
  const [x, y, z] = home;
  const N = W.N;
  assert.ok(C.skyLight(W, x, y, z, 1, 1) > 0.95, 'open ground');
  let lit = 0;
  for (let column = 0; column < N * N; column++) {
    if (C.skyLight(W, column % N, W.hm[column] + 1, (column / N) | 0, 1, 1) > 0.9) lit++;
  }
  assert.ok(lit / (N * N) > 0.75, `ordinary terrain stays lit (${((lit / N / N) * 100).toFixed(0)}% of surfaces)`);
  // a straight tunnel three blocks under the surface, dug the way the crew digs
  for (let k = 0; k < 8; k++) C.dig(W, x + k, y - 3, z);
  const floor = C.skyLight(W, x + 4, y - 3, z, 1, 1);
  const ceiling = C.skyLight(W, x + 4, y - 2, z, 1, -1);
  assert.ok(floor < 0.85 && ceiling <= floor, `tunnel floor ${floor.toFixed(2)}, ceiling ${ceiling.toFixed(2)}`);
  const kept = W.skyT.slice();
  C.skyTable(W);
  assert.deepEqual(kept, W.skyT, 'the table digs update matches one rebuilt from scratch');
});
