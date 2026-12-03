// Terrain is drawn in chunks of 16x16 columns, each remeshed only when something inside it changes (markDirty).
// A chunk has three meshes: opaque blocks, water, and the ghost of the blocks above the cut level.
import { W, cut } from '../game/state.js';
import { mesh } from '../world/mesh.js';
import { freeMesh, mkMesh, upload } from './gl.js';

const CH = 16;
let chunks = [];
const dirty = new Set(); // indices of chunks to remesh before the next frame
let faces = 0; // total faces drawn, for the debug readout

const chunksAcross = () => Math.ceil(W.N / CH);

/** Throws away the old world's chunks and makes empty ones for the current world, all waiting to be meshed. */
function initChunks() {
  for (const chunk of chunks) {
    freeMesh(chunk.o);
    freeMesh(chunk.w);
    freeMesh(chunk.g);
  }
  chunks = [];
  const across = chunksAcross();
  for (let cz = 0; cz < across; cz++) {
    for (let cx = 0; cx < across; cx++) {
      chunks.push({ x0: cx * CH, z0: cz * CH, o: mkMesh(), w: mkMesh(), g: mkMesh(), faces: 0 });
    }
  }
  dirtyAll();
}

function dirtyAll() {
  for (let i = 0; i < chunks.length; i++) dirty.add(i);
}

/** Marks every chunk within `radius` columns of (x, z) for remeshing; a block's faces and AO reach its neighbours. */
function markDirty(x, z, radius = 1) {
  const across = chunksAcross();
  const firstZ = Math.max(0, Math.floor((z - radius) / CH));
  const lastZ = Math.min(across - 1, Math.floor((z + radius) / CH));
  const firstX = Math.max(0, Math.floor((x - radius) / CH));
  const lastX = Math.min(across - 1, Math.floor((x + radius) / CH));
  for (let cz = firstZ; cz <= lastZ; cz++) {
    for (let cx = firstX; cx <= lastX; cx++) dirty.add(cz * across + cx);
  }
}

/** Remeshes every dirty chunk. */
function flushDirty() {
  if (!dirty.size) return;
  for (const index of dirty) {
    const chunk = chunks[index];
    const x1 = Math.min(chunk.x0 + CH, W.N);
    const z1 = Math.min(chunk.z0 + CH, W.N);
    const meshed = mesh(W, cut, chunk.x0, chunk.z0, x1, z1);
    upload(chunk.o, meshed.O);
    upload(chunk.w, meshed.Wt);
    chunk.faces = meshed.faces;
    // the ghost is only needed when the cut hides something
    if (cut < W.maxY) upload(chunk.g, mesh(W, cut, chunk.x0, chunk.z0, x1, z1, true).O);
    else chunk.g.count = 0;
  }
  dirty.clear();
  faces = chunks.reduce((total, chunk) => total + chunk.faces, 0);
}

export { CH, chunks, dirty, faces, initChunks, dirtyAll, markDirty, flushDirty };
