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
