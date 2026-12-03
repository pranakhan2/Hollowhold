// The engine core as one object, imported straight from the modules (no DOM or WebGL needed).
import * as blocks from '../src/world/blocks.js';
import * as gen from '../src/world/gen.js';
import * as mesh from '../src/world/mesh.js';
import * as light from '../src/world/light.js';
import * as path from '../src/sim/path.js';
import * as items from '../src/sim/items.js';
import * as jobs from '../src/sim/jobs.js';
import * as build from '../src/sim/build.js';
import * as models from '../src/models.js';
import * as crew from '../src/sim/crew.js';
import * as math from '../src/util/math.js';

export function loadCore() {
  return { ...math, ...blocks, ...gen, ...mesh, ...light, ...path, ...items, ...jobs, ...build, ...models, ...crew };
}

/**
 * A fresh world with its job state, plus `home`: the spawn cell the game would use for the crew (the dry land cell
 * nearest the middle that belongs to the largest walkable region).
 */
export function makeWorld(C, seed, options = {}) {
  const W = C.generate(seed, options.size || 128, { mtn: 0.8, sea: 30, forest: 0.2, rivers: 0.5, ...options.params });
  C.initWorldState(W);
  C.label(W);
  const N = W.N;
  const middle = N >> 1;
  // search outward from the middle in square rings
  for (let ring = 0; ring < N; ring++) {
    for (let dz = -ring; dz <= ring; dz++) {
      for (let dx = -ring; dx <= ring; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
        const x = middle + dx;
        const z = middle + dz;
        const column = x + N * z;
        if (W.lab[column] === W.big && W.hm[column] > W.sea) return { W, home: [x, W.hm[column] + 1, z] };
      }
    }
  }
  throw new Error('no spawn cell');
}
