// The engine core as one object, imported straight from the modules (no DOM or WebGL needed).
import * as blocks from '../src/world/blocks.js';
import * as gen from '../src/world/gen.js';
import * as mesh from '../src/world/mesh.js';
import * as light from '../src/world/light.js';
import * as path from '../src/sim/path.js';
import * as items from '../src/sim/items.js';
import * as jobs from '../src/sim/jobs.js';
import * as models from '../src/models.js';
import * as crew from '../src/sim/crew.js';
import * as math from '../src/util/math.js';

export function loadCore() {
  return { ...math, ...blocks, ...gen, ...mesh, ...light, ...path, ...items, ...jobs, ...models, ...crew };
}

// A fresh world with its job state, plus the spawn cell the game would use for the crew.
export function makeWorld(C, seed, opts = {}) {
  const W = C.generate(seed, opts.size || 128, { mtn: .8, sea: 30, forest: .2, rivers: .5, ...opts.params });
  C.initWorldState(W); C.label(W);
  const N = W.N, c = N >> 1;
  for (let r = 0; r < N; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
    const x = c + dx, z = c + dz;
    if (W.lab[x + N * z] === W.big && W.hm[x + N * z] > W.sea) return { W, home: [x, W.hm[x + N * z] + 1, z] };
  }
  throw new Error('no spawn cell');
}
