// Bushes and flat overlays: dig and build marks, stockpile tiles, selection and drag boxes. Each rebuild fills one of the
// vertex arrays from gl.js; frame.js draws them.
import { W, cut, vis } from '../game/state.js';
import { Geo } from '../models.js';
import { clamp } from '../util/math.js';
import { H, OP } from '../world/blocks.js';
import { buildV, bushBare, bushRipe, desV, fillModel, gl, slotV } from './gl.js';

// The six faces of a box as corner numbers (see boxCorner), in the order +x, -x, +y, -y, +z, -z.
const BOX_FACES = [[1, 3, 7, 5], [0, 4, 6, 2], [2, 6, 7, 3], [0, 1, 5, 4], [4, 5, 7, 6], [0, 2, 3, 1]];
// The twelve edges of a box as pairs of corner numbers.
const BOX_EDGES = [[0, 1], [1, 3], [3, 2], [2, 0], [4, 5], [5, 7], [7, 6], [6, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

/** Corner `i` of the box from `low` to `high`: bits 1, 2 and 4 of i pick the high x, y and z. */
const boxCorner = (low, high, i) => [i & 1 ? high[0] : low[0], i & 2 ? high[1] : low[1], i & 4 ? high[2] : low[2]];

/** Appends a box face (four corner numbers) to `vertices` as two triangles. */
function pushFace(vertices, low, high, face) {
  const corner = (i) => boxCorner(low, high, face[i]);
  vertices.push(...corner(0), ...corner(1), ...corner(2), ...corner(0), ...corner(2), ...corner(3));
}

/** The position of cell index `cell` as [x, y, z]. */
function cellPosition(cell, N) {
  const layerSize = N * N;
  const y = Math.floor(cell / layerSize);
  const rest = cell - y * layerSize;
  const z = Math.floor(rest / N);
  return [rest - z * N, y, z];
}

/**
 * Rebuilds the two bush meshes (ripe and picked). Each bush is two nested cut-out cubes, brightened when it is
 * marked for foraging.
 */
function rebuildBushes() {
  if (!W) return;
  W.bushDirty = false;
  const ripe = new Geo();
  const bare = new Geo();
  for (const bush of W.bushes) {
    if (bush.gone || !vis(bush.y)) continue;
    const model = bush.ripe ? ripe : bare;
    const brightness = Math.min(255, 255 * bush.tint * (bush.mark ? 1.18 : 1));
    const colour = [brightness, brightness, brightness];
    model.leaf = 1;
    model.ao = (y) => 0.5 + 0.5 * clamp((y - bush.y) / 0.8, 0, 1);
    model.box(bush.x + 0.05, bush.y, bush.z + 0.05, bush.x + 0.95, bush.y + 0.84, bush.z + 0.95, colour);
    model.box(bush.x + 0.22, bush.y, bush.z + 0.22, bush.x + 0.78, bush.y + 0.62, bush.z + 0.78, colour);
  }
  fillModel(bushRipe, ripe);
  fillModel(bushBare, bare);
}

/** Rebuilds the job marks: dig marks, and the blocks waiting to be built. */
function rebuildMarks() {
  rebuildDigMarks();
  rebuildBuildMarks();
}

/** The dig marks: a slightly oversized box around each marked block, with only its open faces drawn. */
function rebuildDigMarks() {
  if (!W) return;
  const N = W.N;
  const vertices = [];
  const top = Math.min(cut, H - 1);
  const MARGIN = 0.02;
  const open = (x, y, z) => x < 0 || z < 0 || x >= N || z >= N || y > top || !OP[W.vox[x + N * (z + N * y)]];
  for (const cell of W.desSet) {
    const [x, y, z] = cellPosition(cell, N);
    if (y > top) continue;
    const low = [x - MARGIN, y - MARGIN, z - MARGIN];
    const high = [x + 1 + MARGIN, y + 1 + MARGIN, z + 1 + MARGIN];
    const faceOpen = [open(x + 1, y, z), open(x - 1, y, z), open(x, y + 1, z), open(x, y - 1, z), open(x, y, z + 1), open(x, y, z - 1)];
    for (let f = 0; f < 6; f++) if (faceOpen[f]) pushFace(vertices, low, high, BOX_FACES[f]);
  }
  setFlat(desV, vertices);
}

/**
 * The build marks: a slightly smaller box in each cell waiting for a block, like a pencilled outline of what is to
 * come. All its faces are drawn, since it stands in open air.
 */
function rebuildBuildMarks() {
  if (!W) return;
  const N = W.N;
  const vertices = [];
  const INSET = 0.06;
  for (const cell of W.build.keys()) {
    const [x, y, z] = cellPosition(cell, N);
    if (!vis(y)) continue;
    const low = [x + INSET, y + INSET * 0.3, z + INSET];
    const high = [x + 1 - INSET, y + 1 - INSET, z + 1 - INSET];
    for (const face of BOX_FACES) pushFace(vertices, low, high, face);
  }
  setFlat(buildV, vertices);
}

/** Rebuilds the stockpile tiles: an inset square just above each tile's floor. */
function rebuildSlots() {
  if (!W) return;
  const N = W.N;
  const vertices = [];
  const INSET = 0.07;
  for (const cell of W.slots.keys()) {
    const [x, y, z] = cellPosition(cell, N);
    if (!vis(y)) continue;
    const height = y + 0.035;
    const near = INSET;
    const far = 1 - INSET;
    vertices.push(x + near, height, z + near, x + near, height, z + far, x + far, height, z + far);
    vertices.push(x + near, height, z + near, x + far, height, z + far, x + far, height, z + near);
  }
  setFlat(slotV, vertices);
}

/** Uploads `vertices` (x, y, z, ...) into flat vertex array `target`. */
function setFlat(target, vertices) {
  gl.bindBuffer(gl.ARRAY_BUFFER, target.b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW);
  target.n = vertices.length / 3;
}

/** Fills `target` with the edges of the box from `low` to `high`, as lines. */
function boxLines(target, low, high) {
  const vertices = [];
  for (const [from, to] of BOX_EDGES) vertices.push(...boxCorner(low, high, from), ...boxCorner(low, high, to));
  setFlat(target, vertices);
}

/** Fills `target` with the faces of the box from `low` to `high`, as triangles. */
function boxFill(target, low, high) {
  const vertices = [];
  for (const face of BOX_FACES) pushFace(vertices, low, high, face);
  setFlat(target, vertices);
}

export { rebuildBushes, rebuildMarks, rebuildSlots, setFlat, boxLines, boxFill };
