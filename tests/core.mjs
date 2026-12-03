// Loads the engine core (everything between /*CORE*/ and /*END CORE*/ in index.html) so it can run in Node
// without a browser. When the code is split into modules, replace this with plain imports.
import { readFileSync } from 'node:fs';

const NAMES = ['generate', 'initWorldState', 'computeShade', 'label', 'search', 'workGoal', 'itemGoal', 'slotGoal',
  'dig', 'addItem', 'placeAt', 'unplace', 'standable', 'setDes', 'topFirst', 'safeDig', 'floodReach', 'isBad',
  'minable', 'roomFor', 'accepts', 'newSlot', 'reserveSlot', 'releaseSlot', 'slotType', 'freeSlots', 'mesh',
  'ITEMS', 'CATS', 'CAP', 'isA', 'H', 'OP', 'D8'];

export function loadCore() {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const a = html.indexOf('/*CORE*/'), b = html.indexOf('/*END CORE*/');
  if (a < 0 || b < 0) throw new Error('CORE markers not found in index.html');
  return new Function(html.slice(a, b) + `\nreturn {${NAMES.join(',')}};`)();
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
