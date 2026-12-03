// Idle crew with nothing reachable to do: each failed search floods everywhere they can reach, so it must back off
// (not repeat on every wander step), and an order from the player must still be picked up at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from './core.mjs';
import { CFG } from '../src/config.js';

const C = loadCore();
const N = 16, TOP = 10, K = (x, y, z) => x + N * (z + N * y);

function flatWorld() {
  const vox = new Uint8Array(N * N * C.H), hm = new Int16Array(N * N).fill(TOP);
  for (let i = 0; i < N * N; i++) for (let y = 0; y <= TOP; y++) vox[i + N * N * y] = y ? (y === TOP ? C.DIRT : C.STONE) : C.BEDROCK;
  const W = { vox, hm, N, sea: 2, trees: [], tgrid: new Int32Array(N * N), bushes: [], logs: [], maxY: TOP + 4, seed: 1 };
  C.initWorldState(W); C.label(W);
  return W;
}

test('with only unreachable work marked, idle people back off instead of searching every step', () => {
  const W = flatWorld();
  C.setDes(W, K(8, 3, 8), true); // deep inside solid stone: nobody can stand next to it
  const crew = C.createCrew(W, { rand: C.mulberry(3) }, [{ id: 0, name: 'Ada', look: {}, c: [4, TOP + 1, 4], face: 0, moves: [], carry: null }]);
  const c = crew.cits[0];
  let t = 0; while (t < 40) { t += .05; crew.update(.05, t * 1000); }
  const { rescanSeconds: r, maxRescanSeconds: m } = CFG.crew.jobs;
  // 40 s of misses at 1.2, 2.4, 4.8, 6, 6... seconds apart is about 9; searching on every wander step would be hundreds
  assert.ok(c.miss >= 3 && c.miss <= Math.ceil(40 / r), `${c.miss} failed searches in 40 s`);
  assert.ok(c.scan - t * 1000 <= m * 1000 + 800, 'the wait never grows past maxRescanSeconds');

  // the player marks something reachable: everyone looks again straight away (what the UI does)
  C.setDes(W, K(6, TOP, 6), true); for (const p of crew.cits) p.scan = p.miss = 0;
  const t0 = t; while (t < t0 + 15 && W.desSet.has(K(6, TOP, 6))) { t += .05; crew.update(.05, t * 1000); }
  assert.ok(!W.desSet.has(K(6, TOP, 6)), 'the new block was dug');
  assert.equal(c.miss, 0, 'finding work resets the back-off');
});
