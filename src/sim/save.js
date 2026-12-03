// Saving and loading.
//
// A save is a full snapshot (blocks, trees, bushes, items, stockpiles, marked jobs, people), so it doesn't depend on
// world generation staying the same between versions. People load idle: work in progress is dropped and picked up
// again, while marks, stockpiles, carried items and move orders are kept.
//
// No DOM: snapshot and restore work on plain data, and pack and unpack gzip the block grid with the standard
// CompressionStream.
//
// Any change to what a save holds must bump SAVE_VERSION and keep loading the previous version, or players lose
// their colonies.
//
// Versions: 1 the first; 2 adds cells marked for building (build); 3 adds windows with closed shutters (shut).
// Built blocks, doors and windows need nothing new: they are blocks, and W.decor is rebuilt from the grid.
import { DOOR, H, OP, WINDOW } from '../world/blocks.js';
import { computeShade } from '../world/gen.js';
import { newSlot, placeAt } from './items.js';
import { initWorldState, setDes } from './jobs.js';
import { label } from './path.js';

const SAVE_VERSION = 3;
/** The oldest save format this version still loads. */
const OLDEST_LOADABLE = 1;

/** A save of world W and people `cits`. `meta` is the game shell's own data (seed text, sliders, camera), kept as is. */
function snapshot(W, cits, meta = {}) {
  const itemNumber = new Map(W.items.map((item, index) => [item, index]));
  return {
    v: SAVE_VERSION,
    meta,
    N: W.N,
    sea: W.sea,
    maxY: W.maxY,
    seed: W.seed,
    time: W.time,
    gid: W.gid,
    stairs: W.stairs || 0,
    vox: W.vox.slice(),
    trees: W.trees.map(({ x, z, y, kind, s, rot, tint, tilt, fd, mark, state, ft, gone }) => ({ x, z, y, kind, s, rot, tint, tilt, fd, mark, state, ft, gone })),
    bushes: W.bushes.map(({ x, y, z, ripe, regrow, mark, gone, tint }) => ({ x, y, z, ripe, regrow, mark, gone, tint })),
    items: W.items.map((item) => [item.type, item.x, item.y, item.z, item.rot]),
    slots: [...W.slots.keys()],
    des: [...W.desSet],
    part: [...W.part],
    force: [...(W.force || [])],
    build: [...W.build].map(([cell, mark]) => [cell, mark.type]),
    shut: [...W.shut],
    people: cits.map((person) => ({
      id: person.id,
      name: person.name,
      look: person.look,
      c: person.c.slice(),
      face: person.face,
      moves: person.moves.map((move) => move.slice()),
      // what someone carries is saved as its index in the item list
      carry: person.carry ? itemNumber.get(person.carry) : -1,
    })),
  };
}

/** Rebuilds a world from a save. Returns { W, people }, ready for createCrew(W, hooks, people). */
function restore(save) {
  if (!save || !(save.v >= OLDEST_LOADABLE && save.v <= SAVE_VERSION)) {
    const readable = `${OLDEST_LOADABLE} to ${SAVE_VERSION}`;
    throw new Error(`this save is format ${save && save.v}, but this version of the game reads formats ${readable}`);
  }
  const N = save.N;
  const vox = save.vox instanceof Uint8Array ? save.vox : new Uint8Array(save.vox);
  const hm = surfaceHeights(vox, N);

  const trees = save.trees.map((tree) => ({ ...tree, tilt: tree.state ? tree.tilt : 0, claim: null }));
  const tgrid = new Int32Array(N * N);
  trees.forEach((tree, index) => {
    if (!tree.gone) tgrid[tree.x + N * tree.z] = index + 1;
  });
  const bushes = save.bushes.map((bush) => ({ ...bush, claim: null }));

  const W = { vox, hm, N, sea: save.sea, trees, tgrid, bushes, logs: [], maxY: save.maxY, seed: save.seed };
  initWorldState(W);
  computeShade(W);
  label(W);
  W.time = save.time;
  W.gid = save.gid;
  if (save.stairs) W.stairs = save.stairs;
  W.bushDirty = true;

  for (const cell of save.des) setDes(W, cell, true);
  for (const [cell, part] of save.part) W.part.set(cell, part);
  if (save.force.length) W.force = new Set(save.force);
  for (const cell of save.slots) W.slots.set(cell, newSlot());
  for (const [cell, type] of save.build || []) W.build.set(cell, { type, claim: null }); // none before version 2
  for (let cell = 0; cell < vox.length; cell++) if (vox[cell] === DOOR || vox[cell] === WINDOW) W.decor.add(cell);
  for (const cell of save.shut || []) W.shut.add(cell); // none before version 3

  // carried items are held, not lying anywhere
  const carried = new Set(save.people.map((person) => person.carry).filter((index) => index >= 0));
  W.items = save.items.map(([type, x, y, z, rot], index) => {
    const item = { type, x, y, z, rot, pile: false, res: false, skip: 0 };
    if (!carried.has(index)) placeAt(W, item);
    return item;
  });

  const people = save.people.map((person) => ({ ...person, carry: person.carry >= 0 ? W.items[person.carry] : null }));
  return { W, people };
}

/** Each column's surface height: its highest solid block, which is what digging keeps W.hm as. */
function surfaceHeights(vox, N) {
  const heights = new Int16Array(N * N);
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      let y = H - 1;
      while (y > 0 && !OP[vox[x + N * (z + N * y)]]) y--;
      heights[x + N * z] = y;
    }
  }
  return heights;
}

// For storage: the block grid is most of a save (3.5 MB at size 192) and compresses to a small fraction of that.
async function gzipThrough(bytes, StreamClass) {
  const stream = new Blob([bytes]).stream().pipeThrough(new StreamClass('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A save with its block grid compressed (unchanged where the browser can't compress). */
async function pack(save) {
  if (typeof CompressionStream !== 'function') return save;
  return { ...save, vox: await gzipThrough(save.vox, CompressionStream), gz: true };
}

/** A save with its block grid uncompressed again. */
async function unpack(save) {
  if (!save || !save.gz) return save;
  return { ...save, vox: await gzipThrough(save.vox, DecompressionStream), gz: false };
}

export { SAVE_VERSION, snapshot, restore, pack, unpack };
