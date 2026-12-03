// Saving and loading: a colony saved mid-work must come back the same, and its crew must be able to carry on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, makeWorld } from './core.mjs';
import * as S from '../src/sim/save.js';

const C = loadCore();

// A colony with history: a dig half done, loose stone and logs being hauled to a stockpile, trees and bushes marked.
function busyColony() {
  const { W, home: s } = makeWorld(C, 'abc', { params: { mtn: .5, forest: .6 } });
  const N = W.N, K = (x, y, z) => x + N * (z + N * y);
  for (let z = s[2] + 2; z < s[2] + 7; z++) for (let x = s[0] + 2; x < s[0] + 8; x++) {
    const t = W.hm[x + N * z]; for (let y = t; y > t - 2; y--) if (C.minable(W.vox[K(x, y, z)])) C.setDes(W, K(x, y, z), true);
  }
  let tiles = 0;
  for (let z = s[2] - 4; z <= s[2] + 4 && tiles < 6; z++) for (let x = s[0] - 4; x <= s[0] - 1 && tiles < 6; x++) {
    const y = W.hm[x + N * z] + 1; if (C.standable(W, x, y, z)) { W.slots.set(K(x, y, z), C.newSlot()); tiles++; }
  }
  for (let k = 0; k < 10; k++) { const x = s[0] + 1 + (k % 3), z = s[2] - 3 - (k / 3 | 0); C.addItem(W, k % 4 ? 'stone' : 'logs', x, W.hm[x + N * z] + 1, z); }
  const near = (o, r) => Math.abs(o.x - s[0]) < r && Math.abs(o.z - s[2]) < r;
  const tree = W.trees.find(t => near(t, 25)); if (tree) tree.mark = true;
  for (const b of W.bushes.filter(b => near(b, 30)).slice(0, 3)) b.mark = true;
  const crew = C.createCrew(W, { rand: C.mulberry(5) });
  let t = 0; while (t < 12) { t += .05; crew.update(.05, t * 1000); }
  return { W, crew, home: s };
}

const strip = W => ({
  vox: Buffer.from(W.vox).toString('base64'), hm: [...W.hm], tgrid: [...W.tgrid], time: W.time,
  trees: W.trees.map(({ x, z, gone, mark, state }) => [x, z, gone, mark, state]),
  bushes: W.bushes.map(({ x, z, ripe, regrow, mark, gone }) => [x, z, ripe, regrow, mark, gone]),
  items: W.items.map(i => [i.type, i.x, i.y, i.z, i.pile]),
  slots: [...W.slots].map(([k, sl]) => [k, sl.items.map(i => W.items.indexOf(i))]),
  loose: [...W.itemAt].map(([k, a]) => [k, a.map(i => W.items.indexOf(i))]),
  des: [...W.desSet].sort((a, b) => a - b), part: [...W.part].sort((a, b) => a[0] - b[0]),
});

test('a colony saved mid-work loads back block for block and item for item', async () => {
  const { W, crew } = busyColony();
  assert.ok(W.desSet.size > 0 && W.items.length > 0, 'the save has unfinished work and items in it');
  const carrying = crew.cits.filter(c => c.carry).length;
  // what IndexedDB does to it: compress, structured-clone, decompress
  const stored = structuredClone(await S.pack(S.snapshot(W, crew.cits, { note: 'hi' })));
  const { W: W2, people } = S.restore(await S.unpack(stored));
  assert.deepEqual(strip(W2), strip(W));
  assert.equal(stored.meta.note, 'hi');
  assert.equal(W2.claim.size, 0, 'nobody holds a claim after loading');
  const crew2 = C.createCrew(W2, {}, people);
  assert.deepEqual(crew2.cits.map(c => [c.name, c.c, c.look]), crew.cits.map(c => [c.name, c.c, c.look]));
  assert.equal(crew2.cits.filter(c => c.carry).length, carrying, 'carried items stay carried');
  for (const c of crew2.cits) if (c.carry) assert.ok(W2.items.includes(c.carry));
});

test('the loaded crew finishes the work and stocks the stockpile', () => {
  const { W, crew, home } = busyColony();
  const { W: W2, people } = S.restore(S.snapshot(W, crew.cits));
  const total = W2.desSet.size, crew2 = C.createCrew(W2, { rand: C.mulberry(9) }, people);
  // run until nothing is marked, carried or lying loose (not just until the digging stops: the crew may be off foraging)
  let t = 0; while ((W2.desSet.size || W2.itemAt.size || crew2.cits.some(c => c.carry)) && t < 900) { t += .05; crew2.update(.05, t * 1000); }
  assert.ok(W2.desSet.size <= Math.max(2, total * .05), `${W2.desSet.size} of ${total} marked blocks left`);
  assert.ok(crew2.cits.every(c => !c.carry), 'everything carried was put down');
  let stored = 0; for (const sl of W2.slots.values()) stored += sl.items.length;
  assert.ok(stored > 0, 'items reached the stockpile');
  assert.ok(crew2.cits.every(m => C.search(W2, m.c, (x, y, z) => x === home[0] && y === home[1] && z === home[2], home)), 'nobody stranded');
});

test('a 192 world saves small, and an unknown save format is refused clearly', async () => {
  const { W } = makeWorld(C, 'size', { size: 192, params: { mtn: .2, sea: 25, forest: .4, rivers: .7 } }), c = C.createCrew(W);
  const packed = await S.pack(S.snapshot(W, c.cits));
  assert.ok(packed.vox.length < 400_000, `blocks compress to ${(packed.vox.length / 1024).toFixed(0)} KB`);
  assert.throws(() => S.restore({ ...packed, v: 99 }), /format 99/);
});
