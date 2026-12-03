// Headless simulations of the crew. These are the scenarios that caught real bugs during development:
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

// Four workers with claims, sectors, the dig safety re-check and step-aside, as in the game loop.
function crewSim(seed, mode, w, d, depth) {
  const { W, home: s } = makeWorld(C, seed);
  const N = W.N, NN = N * N, K = (x, y, z) => x + N * (z + N * y);
  const spots = []; C.search(W, s, (x, y, z) => { spots.push([x, y, z]); return spots.length >= 40; }, null, 3000);
  const crew = [0, 1, 2, 3].map(i => ({ id: i, c: spots[i * 9].slice(), busy: 0, job: null, wait: 0 }));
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
  let t = 0, idle = 0, lastFlood = -99;
  while (W.desSet.size && t < 4000) {
    t += .5; W.now = t * 1000; let any = false;
    if (t - lastFlood >= 3) { lastFlood = t; C.floodReach(W, crew.map(m => m.c)); }
    for (const m of crew) {
      if (m.busy > t) { any = true; continue; }
      if (m.job) {
        const j = m.job; m.job = null;
        const o = crew.find(o => o !== m && K(...o.c) === j.i + NN);
        if (o) {
          m.wait += .5;
          if (!o.job) for (const [dx, dz] of C.D8) { const q = [o.c[0] + dx, o.c[1], o.c[2] + dz]; if (C.standable(W, ...q) && !W.des[K(q[0], q[1] - 1, q[2])]) { o.c = q; break; } }
          if (m.wait < 3) { m.job = j; m.busy = t + .5; any = true; continue; }
          m.wait = 0; W.claim.delete(j.i); m.busy = t + 1; any = true; continue;
        }
        m.wait = 0;
        if (W.des[j.i]) { if (C.safeDig(W, m.c, j.b)) { C.dig(W, ...j.b); per[m.id]++; } else (W.bad || (W.bad = new Map())).set(j.i, W.now); }
        W.claim.delete(j.i);
      }
      const occ = new Set(crew.filter(o => o !== m).map(o => K(...o.c)));
      const mine = p => { const o = W.owner.get(p); return o === undefined || o === m.id; };
      let r = C.search(W, m.c, C.workGoal(W, m.id, occ, i => { const p = W.part.get(i); return p === undefined || mine(p); }), null, 30000);
      if (!r) { for (const [p, o] of [...W.owner]) if (o === m.id) W.owner.delete(p); r = C.search(W, m.c, C.workGoal(W, m.id, occ, null)); }
      if (r && r.res.type === 'mine') {
        W.claim.set(r.res.i, m.id); const p = W.part.get(r.res.i); if (p !== undefined && !W.owner.has(p)) W.owner.set(p, m.id);
        m.job = r.res; m.c = r.end; m.busy = t + r.path.length / 2.6 + 1.5; any = true;
      }
    }
    if (!any) { if (++idle > 40) break; } else idle = 0;
  }
  const back = crew.every(m => C.search(W, m.c, (x, y, z) => x === s[0] && y === s[1] && z === s[2], s));
  return { total, dug: total - W.desSet.size, per, back };
}

for (const [seed, mode, w, d, depth, min] of [
  ['abc', 'flatten', 12, 10, 0, .97], ['123', 'flatten', 16, 12, 0, .97],
  ['abc', 'dig', 8, 6, 5, .95], ['q9', 'dig', 10, 10, 4, .95]]) {
  test(`crew ${mode} ${w}x${d} on "${seed}": nearly all dug, nobody stranded, work shared`, () => {
    const r = crewSim(seed, mode, w, d, depth);
    assert.ok(r.dug / r.total >= min, `dug ${r.dug}/${r.total}`);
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
