// Headless simulations of the crew, running the game's own crew loop. These are the scenarios that caught real bugs during development:
// a digger trapping himself, two safe digs racing into an unsafe pair, pinnacles blocking the work below them,
// and idle people standing on the last block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore, makeWorld } from './core.mjs';

const C = loadCore();

test('every path step is a legal move', () => {
  const { W, home } = makeWorld(C, 'lake7');
  const N = W.N, cells = [];
  C.search(W, home, (x, y, z) => { cells.push([x, y, z]); return false; }, null, 20000);
  for (let k = 0; k < 25; k++) {
    const t = cells[(k * 7919) % cells.length];
    const r = C.search(W, home, (x, y, z) => x === t[0] && y === t[1] && z === t[2], t);
    assert.ok(r, 'reachable cells have a path');
    let p = home;
    for (const q of r.path) {
      assert.equal(Math.max(Math.abs(q[0] - p[0]), Math.abs(q[2] - p[2])), 1, 'one cell sideways per step');
      assert.ok(Math.abs(q[1] - p[1]) <= 1, 'climb or drop at most one block');
      assert.ok(C.standable(W, ...q));
      p = q;
    }
  }
});

// The real crew loop (sim/crew.js) on a marked area, stepped at the game's frame time with seeded randomness.
// Marking (and the strips per person) copies what the Dig and Flatten tools do in ui/tools.js.
function crewSim(seed, mode, w, d, depth) {
  const { W, home: s } = makeWorld(C, seed);
  const N = W.N, NN = N * N, K = (x, y, z) => x + N * (z + N * y);
  const x0 = s[0] + 2, z0 = s[2] + 2, x1 = x0 + w - 1, z1 = z0 + d - 1;
  if (mode === 'flatten') {
    let lo = 1e9; for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) lo = Math.min(lo, W.hm[x + N * z]);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) for (let y = lo + 1; y < C.H; y++) { const i = K(x, y, z); if (C.minable(W.vox[i])) C.setDes(W, i, true); }
  } else {
    const steps = new Map(); for (let k = 1; k <= Math.min(depth - 1, w - 1); k++) steps.set((x0 + k - 1) + N * z0, k);
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      let t = C.H - 1; while (t > 0 && !C.OP[W.vox[K(x, t, z)]]) t--;
      const dd = steps.get(x + N * z) || depth;
      for (let y = t; y > t - dd && y > 0; y--) { const i = K(x, y, z); if (C.minable(W.vox[i])) C.setDes(W, i, true); }
    }
  }
  const parts = Math.min(4, Math.max(1, Math.floor(w * d / 20)));
  for (const i of W.desSet) { const x = (i % NN) % N; W.part.set(i, 8 + Math.min(parts - 1, Math.floor((x - x0) * parts / w))); }
  const total = W.desSet.size, per = [0, 0, 0, 0];
  const crew = C.createCrew(W, { rand: C.mulberry(1), dug: (b, c) => per[c.id]++ });
  const dt = .05;
  let t = 0, left = total, changed = 0;
  while (W.desSet.size && t < 3000) {
    t += dt; crew.update(dt, t * 1000);
    if (W.desSet.size !== left) { left = W.desSet.size; changed = t; }
    else if (t - changed > 60) break; // a game minute without progress: what's left is being kept as steps
  }
  const back = crew.cits.every(m => C.search(W, m.c, (x, y, z) => x === s[0] && y === s[1] && z === s[2], s));
  return { total, dug: total - W.desSet.size, per, back, t };
}

for (const [seed, mode, w, d, depth, min] of [
  ['abc', 'flatten', 12, 10, 0, .97], ['123', 'flatten', 16, 12, 0, .97],
  ['abc', 'dig', 8, 6, 5, .95], ['q9', 'dig', 10, 10, 4, .95]]) {
  test(`crew ${mode} ${w}x${d} on "${seed}": nearly all dug, nobody stranded, work shared`, () => {
    const r = crewSim(seed, mode, w, d, depth);
    assert.ok(r.dug / r.total >= min, `dug ${r.dug}/${r.total} in ${r.t.toFixed(0)} s`);
    assert.ok(r.back, 'every worker can still walk home');
    assert.ok(Math.min(...r.per) >= r.dug / 4 * .6, `even split: ${r.per.join('/')}`);
  });
}

test('stockpiles: one item type per tile, never over the cap, partly filled tiles first', () => {
  const { W, home: s } = makeWorld(C, 'abc', { params: { mtn: .5 } });
  const N = W.N, K = (x, y, z) => x + N * (z + N * y);
  let n = 0;
  for (let z = s[2] - 3; z <= s[2] + 3 && n < 4; z++) for (let x = s[0] - 3; x <= s[0] + 3 && n < 4; x++) {
    const y = W.hm[x + N * z] + 1; if (C.standable(W, x, y, z)) { W.slots.set(K(x, y, z), C.newSlot()); n++; }
  }
  const types = [...Array(7).fill('logs'), ...Array(9).fill('stone'), ...Array(4).fill('coal'), ...Array(2).fill('gold')];
  types.forEach((t, i) => { const x = s[0] + 6 + (i % 5), z = s[2] + (i / 5 | 0); C.addItem(W, t, x, W.hm[x + N * z] + 1, z); });
  let pos = s.slice();
  for (let k = 0; k < 100; k++) {
    const ok = C.roomFor(W); if (ok && !ok.size) break;
    const r = C.search(W, pos, C.itemGoal(W, 1e15, ok)); if (!r) break;
    const it = r.res.it; C.unplace(W, it); pos = r.end;
    const r2 = C.search(W, pos, C.slotGoal(W, it.type, true)) || C.search(W, pos, C.slotGoal(W, it.type, false));
    if (!r2) { C.placeAt(W, it); break; }
    pos = r2.end; Object.assign(it, { x: pos[0], y: pos[1], z: pos[2] }); C.placeAt(W, it);
  }
  for (const sl of W.slots.values()) {
    if (!sl.items.length) continue;
    const t = C.slotType(sl);
    assert.ok(sl.items.every(i => i.type === t), 'single type per tile');
    assert.ok(sl.items.length <= C.CAP[t], 'within cap');
  }
  const counts = [...W.slots.values()].map(sl => sl.items.length).filter(Boolean);
  assert.ok(counts.filter(c => c < C.CAP.stone && c < C.CAP.logs).length <= 2, 'tiles get filled before new ones are started');
});
