// Idle crew with nothing reachable to do: each failed search floods everywhere they can reach, so it must back off
// (not repeat on every wander step), and an order from the player must still be picked up at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from './core.mjs';
import { CFG } from '../src/config.js';

const C = loadCore();
const N = 16;
const TOP = 10;
const cellIndex = (x, y, z) => x + N * (z + N * y);

/** Flat ground: bedrock, stone, and dirt on top at y=10. */
function flatWorld() {
  const vox = new Uint8Array(N * N * C.H);
  const hm = new Int16Array(N * N).fill(TOP);
  for (let i = 0; i < N * N; i++) {
    for (let y = 0; y <= TOP; y++) vox[i + N * N * y] = y ? (y === TOP ? C.DIRT : C.STONE) : C.BEDROCK;
  }
  const W = { vox, hm, N, sea: 2, trees: [], tgrid: new Int32Array(N * N), bushes: [], logs: [], maxY: TOP + 4, seed: 1 };
  C.initWorldState(W);
  C.label(W);
  return W;
}

test('with only unreachable work marked, idle people back off instead of searching every step', () => {
  const W = flatWorld();
  C.setDes(W, cellIndex(8, 3, 8), true); // deep inside solid stone: nobody can stand next to it
  const saved = { id: 0, name: 'Ada', look: {}, c: [4, TOP + 1, 4], face: 0, moves: [], carry: null };
  const crew = C.createCrew(W, { rand: C.mulberry(3) }, [saved]);
  const person = crew.cits[0];
  let seconds = 0;
  while (seconds < 40) {
    seconds += 0.05;
    crew.update(0.05, seconds * 1000);
  }
  const { rescanSeconds, maxRescanSeconds } = CFG.crew.jobs;
  // 40 s of misses at 1.2, 2.4, 4.8, 6, 6... seconds apart is about 9; searching on every wander step would be hundreds
  assert.ok(person.miss >= 3 && person.miss <= Math.ceil(40 / rescanSeconds), `${person.miss} failed searches in 40 s`);
  assert.ok(person.scan - seconds * 1000 <= maxRescanSeconds * 1000 + 800, 'the wait never grows past maxRescanSeconds');

  // the player marks something reachable: everyone looks again straight away (what the UI does)
  const reachableBlock = cellIndex(6, TOP, 6);
  C.setDes(W, reachableBlock, true);
  for (const other of crew.cits) other.scan = other.miss = 0;
  const orderedAt = seconds;
  while (seconds < orderedAt + 15 && W.desSet.has(reachableBlock)) {
    seconds += 0.05;
    crew.update(0.05, seconds * 1000);
  }
  assert.ok(!W.desSet.has(reachableBlock), 'the new block was dug');
  assert.equal(person.miss, 0, 'finding work resets the back-off');
});
