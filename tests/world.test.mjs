import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, makeWorld } from './core.mjs';

const C = loadCore();
const DEFAULTS = { mtn: .2, sea: 25, forest: .4, rivers: .7 };

test('the same seed always builds the same world', () => {
  const a = C.generate('repeatable', 96, DEFAULTS), b = C.generate('repeatable', 96, DEFAULTS);
  assert.deepEqual(a.hm, b.hm);
  assert.equal(a.trees.length, b.trees.length);
  assert.equal(a.bushes.length, b.bushes.length);
});

test('default settings give land, trees and berry bushes', () => {
  for (const seed of ['abc', 'lake7', '123']) {
    const W = C.generate(seed, 128, DEFAULTS);
    let land = 0; for (const h of W.hm) if (h >= W.sea) land++;
    assert.ok(land / W.hm.length > .5, `${seed}: mostly land`);
    assert.ok(W.trees.length > 50, `${seed}: has trees`);
    assert.ok(W.bushes.length > 10, `${seed}: has bushes`);
    for (const h of W.hm) assert.ok(h >= 4 && h < C.H - 10, 'heights stay inside the world');
  }
});

test('meshing a chunk produces sane triangles', () => {
  const { W } = makeWorld(C, 'abc');
  const m = C.mesh(W, C.H - 1, 0, 0, 16, 16);
  assert.ok(m.faces > 100);
  for (const B of [m.O, m.Wt]) for (let i = 0; i < B.ni; i++) assert.ok(B.i[i] < B.nv, 'index in range');
});

test('item catalogue: leaves inherit from their categories', () => {
  assert.equal(C.ITEMS.berries.edible, true);
  assert.equal(C.ITEMS.berries.nutrition, 2, 'leaf overrides category value');
  assert.equal(C.ITEMS.berries.spoils, 600, 'inherited from Fruit');
  assert.deepEqual(C.ITEMS.berries.path, ['food', 'plant', 'fruit', 'berries']);
  assert.ok(C.isA('berries', 'food') && !C.isA('logs', 'food'));
  assert.equal(C.CAP.logs, 3); assert.equal(C.CAP.stone, 5); assert.equal(C.CAP.berries, 4);
});

test('every terrain face carries its material for the shader; grass and snow sides count as dirt and stone', () => {
  const { W } = makeWorld(C, 'abc');
  const m = C.mesh(W, C.H - 1, 0, 0, 32, 32), B = m.O, seen = new Set();
  for (let v = 0; v < B.nv; v += 4) {
    const mt = B.n[v * 4 + 3], up = B.n[v * 4 + 1] > 0;
    for (let k = 1; k < 4; k++) assert.equal(B.n[(v + k) * 4 + 3], mt, 'one material per face');
    assert.ok(C.OP[mt], `material ${mt} is a solid block`);
    if (!up) assert.ok(mt !== C.GRASS && mt !== C.SNOW, 'grass and snow only on top faces');
    seen.add(mt);
  }
  assert.ok(seen.has(C.GRASS) && seen.has(C.DIRT), 'a surface chunk shows grass tops and dirt sides');
});

test('the shader noise cube is centred and wraps without a seam', async () => {
  const { noiseVolume } = await import('../src/world/noise.js');
  const S = 32, v = noiseVolume(S, C.mulberry(7)), I = (x, y, z) => x + S * (y + S * z);
  let sum = 0; for (const x of v) sum += x;
  assert.ok(Math.abs(sum / v.length - 128) < 2, 'centred on 128');
  // the step across the wrap (x = 31 to 0) must be no bigger than steps inside the cube
  let inside = 0, wrap = 0;
  for (let z = 0; z < S; z++) for (let y = 0; y < S; y++) { wrap += Math.abs(v[I(0, y, z)] - v[I(S - 1, y, z)]); inside += Math.abs(v[I(16, y, z)] - v[I(15, y, z)]); }
  assert.ok(wrap < inside * 1.3, `wrap step ${(wrap / S / S).toFixed(1)} vs inside ${(inside / S / S).toFixed(1)}`);
});

test('water surfaces mark which sides touch the shore, for the foam', () => {
  // a 5x5 pond in flat ground: the middle tile has no shore, edge tiles have their outer side, corners their corner
  const N = 16, vox = new Uint8Array(N * N * C.H), K = (x, y, z) => x + N * (z + N * y);
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) for (let y = 0; y <= 10; y++) vox[K(x, y, z)] = y ? C.STONE : C.BEDROCK;
  for (let z = 5; z < 10; z++) for (let x = 5; x < 10; x++) vox[K(x, 10, z)] = C.WATER;
  const W = { vox, N, hm: new Int16Array(N * N).fill(10), maxY: 14 };
  const m = C.mesh(W, C.H - 1, 0, 0, N, N).Wt, mask = new Map();
  for (let v = 0; v < m.nv; v += 4) if (m.n[v * 4 + 1] > 0) {
    const xs = [0, 1, 2, 3].map(k => m.p[(v + k) * 3]), zs = [0, 1, 2, 3].map(k => m.p[(v + k) * 3 + 2]);
    mask.set(`${Math.min(...xs)},${Math.min(...zs)}`, m.c[v * 4 + 3]);
  }
  assert.equal(mask.size, 25, 'one top face per water tile');
  assert.equal(mask.get('7,7'), 0, 'the middle is open water');
  assert.equal(mask.get('9,7'), 1 | 16 | 64, '+x side and its two corners touch land');
  assert.equal(mask.get('5,5'), 2 | 8 | 32 | 64 | 128, 'the -x-z corner tile touches land on two sides');
});
