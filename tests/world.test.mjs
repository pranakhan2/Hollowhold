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

test('default settings give open country: mostly level ground, few cliffs, and low river banks', () => {
  for (const seed of ['abc', 'lake7', '123']) {
    const W = C.generate(seed, 192, DEFAULTS);
    const { N, hm, sea } = W;
    let level = 0;
    let cliffs = 0;
    let pairs = 0;
    let bankRise = 0;
    let waterColumns = 0;
    for (let z = 4; z < N - 4; z++) {
      for (let x = 4; x < N - 4; x++) {
        const height = hm[x + N * z];
        if (height < sea) {
          // how far the land within four columns of this water stands above it
          let highest = 0;
          for (let dz = -4; dz <= 4; dz++) {
            for (let dx = -4; dx <= 4; dx++) highest = Math.max(highest, hm[x + dx + N * (z + dz)] - sea);
          }
          bankRise += highest;
          waterColumns++;
          continue;
        }
        for (const neighbour of [hm[x + 1 + N * z], hm[x + N * (z + 1)]]) {
          const step = Math.abs(neighbour - height);
          pairs++;
          if (step === 0) level++;
          else if (step > 1) cliffs++;
        }
      }
    }
    assert.ok(level / pairs > 0.7, `${seed}: ${Math.round((100 * level) / pairs)}% of neighbouring columns are level`);
    assert.ok(cliffs / pairs < 0.03, `${seed}: cliffs are rare (${((100 * cliffs) / pairs).toFixed(1)}%)`);
    assert.ok(waterColumns > 0 && bankRise / waterColumns < 3.5, `${seed}: banks average ${(bankRise / waterColumns).toFixed(1)} blocks above the water`);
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
    // smoothing rounds turf over the brow of a slope, so "up" means any corner of the face leaning upward
    const facesUp = [0, 1, 2, 3].some((k) => buffer.n[(vertex + k) * 4 + 1] > 0);
    for (let k = 1; k < 4; k++) assert.equal(buffer.n[(vertex + k) * 4 + 3], material, 'one material per face');
    assert.ok(C.OP[material], `material ${material} is a solid block`);
    if (!facesUp) assert.ok(material !== C.GRASS && material !== C.SNOW, 'grass and snow only on faces that lean upward');
    seen.add(material);
  }
  assert.ok(seen.has(C.GRASS) && seen.has(C.DIRT), 'a surface chunk shows grass tops and dirt sides');
});

/** Whether every position in a mesh buffer between two vertices is a whole number (nothing smoothed). */
function isSquare(buffer, firstVertex = 0, lastVertex = buffer.nv) {
  for (let i = firstVertex * 3; i < lastVertex * 3; i++) if (!Number.isInteger(buffer.p[i])) return false;
  return true;
}

test('smoothing: flat ground stays put, a step becomes a slope, and only the drawing changes', () => {
  const N = 16;
  const flat = flatStoneWorld(N);
  assert.ok(isSquare(C.mesh(flat, C.H - 1, 4, 4, 12, 12).O), 'flat ground has nothing to smooth');

  // raise half the world by one block: a straight step along x = 8
  const stepped = flatStoneWorld(N);
  for (let z = 0; z < N; z++) for (let x = 8; x < N; x++) stepped.vox[x + N * (z + N * 11)] = C.STONE;
  const before = stepped.vox.slice();
  const buffer = C.mesh(stepped, C.H - 1, 4, 4, 12, 12).O;
  assert.deepEqual(stepped.vox, before, 'meshing never changes the blocks');
  let moved = 0;
  for (let vertex = 0; vertex < buffer.nv; vertex++) {
    const x = buffer.p[vertex * 3];
    const y = buffer.p[vertex * 3 + 1];
    if (Number.isInteger(x) && Number.isInteger(y)) continue;
    moved++;
    // the brow of the step (y near 12) is pulled back into the high side and down; its foot is pushed out and up
    assert.ok(Math.abs(x - 8) < 0.5 && Math.abs(y - Math.round(y)) < 0.5, 'corners stay within their own block');
    assert.ok(y > 11.5 ? x > 8 && y < 12 : x < 8 && y > 11, `the step leans back as a slope (${x}, ${y})`);
    assert.ok(buffer.n[vertex * 4 + 1] > 0, 'slope corners are shaded as leaning upward');
  }
  assert.ok(moved > 0, 'the corners along the step moved');
});

test('smoothing leaves water banks and built blocks square', () => {
  const N = 16;
  for (const block of [C.WATER, C.BRICK, C.WOOD]) {
    const W = flatStoneWorld(N);
    // one block standing on the flat (or, for water, a one-block pond set into it)
    const y = block === C.WATER ? 10 : 11;
    W.vox[8 + N * (8 + N * y)] = block;
    const meshed = C.mesh(W, C.H - 1, 4, 4, 12, 12);
    assert.ok(isSquare(meshed.O), `${C.NAMES[block]}: the ground and block around it keep their corners`);
  }
  // the same block in plain stone does get rounded
  const W = flatStoneWorld(N);
  W.vox[8 + N * (8 + N * 11)] = C.STONE;
  assert.ok(!isSquare(C.mesh(W, C.H - 1, 4, 4, 12, 12).O), 'a lone stone block is rounded');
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
