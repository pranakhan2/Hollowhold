// Sky visibility, a larger-scale ambient occlusion: how much of the space in front of a surface is solid. Gorges,
// pits, cliff feet, overhangs and tunnels come out darker; open ground stays fully lit. It doesn't depend on the
// sun, so it stays right when a day and night cycle moves it.
//
// W.skyT holds, for each layer y, a running total of solid blocks over x and z ((N+1)^2 entries per layer), so
// counting the solids in any box costs four lookups per layer. It is built once per world (lazily, by the mesher),
// and dig() and place() keep it up to date through skyDug and skyPlaced. It ignores the cut level: lowering the cut
// shows the same lighting, not a sunlit cavern.
import { CFG } from '../config.js';
import { H, OP } from './blocks.js';

/**
 * Builds W.skyT. Entry (i, j) of layer y counts the solid blocks at that height with x < i and z < j, so a
 * rectangle's count is four lookups: total - left strip - near strip + the corner counted twice.
 */
function skyTable(W) {
  const { N, vox } = W;
  const rowLength = N + 1;
  const layerSize = rowLength * rowLength;
  const table = new Uint16Array(layerSize * H);
  for (let y = 0; y < H; y++) {
    const layer = y * layerSize;
    for (let z = 0; z < N; z++) {
      let solidsInRow = 0;
      for (let x = 0; x < N; x++) {
        solidsInRow += OP[vox[x + N * (z + N * y)]];
        table[layer + (x + 1) + rowLength * (z + 1)] = table[layer + (x + 1) + rowLength * z] + solidsInRow;
      }
    }
  }
  return (W.skyT = table);
}

/** Keeps W.skyT exact after the block at (x, y, z) turned from solid to air: every total that included it drops by one. */
function skyDug(W, x, y, z) {
  changeSolidCount(W, x, y, z, -1);
}

/** Keeps W.skyT exact after the block at (x, y, z) turned from air to solid (built): every total including it rises. */
function skyPlaced(W, x, y, z) {
  changeSolidCount(W, x, y, z, 1);
}

function changeSolidCount(W, x, y, z, change) {
  const table = W.skyT;
  if (!table) return;
  const rowLength = W.N + 1;
  const layer = y * rowLength * rowLength;
  for (let j = z + 1; j < rowLength; j++) {
    for (let i = x + 1; i < rowLength; i++) table[layer + i + rowLength * j] += change;
  }
}

/**
 * Counts the solid blocks in the box [xFrom, xTo) x [yFrom, yTo) x [zFrom, zTo). Outside the map counts as air.
 * With `layerStep` above 1 it samples every layerStep-th layer and scales the count up (the far box is a coarse
 * estimate anyway, and this halves its cost).
 */
function solids(W, xFrom, xTo, yFrom, yTo, zFrom, zTo, layerStep = 1) {
  const table = W.skyT;
  const N = W.N;
  const rowLength = N + 1;
  const layerSize = rowLength * rowLength;
  if (xFrom < 0) xFrom = 0;
  if (xTo > N) xTo = N;
  if (zFrom < 0) zFrom = 0;
  if (zTo > N) zTo = N;
  if (yFrom < 0) yFrom = 0;
  if (yTo > H) yTo = H;
  if (xFrom >= xTo || zFrom >= zTo || yFrom >= yTo) return 0;

  // the four table entries at the rectangle's corners, the same in every layer
  const farCorner = xTo + rowLength * zTo;
  const leftEdge = xFrom + rowLength * zTo;
  const nearEdge = xTo + rowLength * zFrom;
  const nearCorner = xFrom + rowLength * zFrom;
  let count = 0;
  let layersSampled = 0;
  for (let y = yFrom; y < yTo; y += layerStep) {
    const layer = y * layerSize;
    count += table[layer + farCorner] - table[layer + leftEdge] - table[layer + nearEdge] + table[layer + nearCorner];
    layersSampled++;
  }
  return (count * (yTo - yFrom)) / layersSampled;
}

/**
 * The share of solid blocks in a box in front of a face corner at (X, Y, Z): above a floor, below a ceiling, or
 * beside a wall from the corner upward. `axis` is the face's axis (0 x, 1 y, 2 z) and `side` the way it faces
 * (+1 or -1); the box is `halfWidth` either side of the corner and `depth` deep.
 */
function frac(W, X, Y, Z, axis, side, halfWidth, depth, layerStep) {
  let xFrom = X - halfWidth;
  let xTo = X + halfWidth;
  let zFrom = Z - halfWidth;
  let zTo = Z + halfWidth;
  let yFrom = Y;
  let yTo = Y + depth;
  if (axis === 1 && side < 0) {
    // a ceiling looks down
    yFrom = Y - depth;
    yTo = Y;
  } else if (axis === 0) {
    xFrom = side > 0 ? X : X - depth;
    xTo = side > 0 ? X + depth : X;
  } else if (axis === 2) {
    zFrom = side > 0 ? Z : Z - depth;
    zTo = side > 0 ? Z + depth : Z;
  }
  const volume = (xTo - xFrom) * (yTo - yFrom) * (zTo - zFrom);
  return solids(W, xFrom, xTo, yFrom, yTo, zFrom, zTo, layerStep) / volume;
}

// How much the near box (3 either side, 4 deep) counts against the far one (6 either side, 8 deep).
const NEAR_BOX_WEIGHT = 0.55;
// Up to `openUpTo` solid counts as open (ordinary slopes and hills stay fully lit); from `enclosedFrom` on it is
// fully enclosed and as dark as `darkest` (config/view.json skyLight).
const { darkest: DARKEST, openUpTo: OPEN_UP_TO, enclosedFrom: ENCLOSED_FROM } = CFG.view.skyLight;

/** Brightness factor for a face corner, from DARKEST (enclosed) to 1 (open sky). */
function skyLight(W, X, Y, Z, axis, side) {
  if (!W.skyT) skyTable(W);
  const solidShare =
    NEAR_BOX_WEIGHT * frac(W, X, Y, Z, axis, side, 3, 4, 1) + (1 - NEAR_BOX_WEIGHT) * frac(W, X, Y, Z, axis, side, 6, 8, 2);
  const enclosure = Math.min(Math.max((solidShare - OPEN_UP_TO) / (ENCLOSED_FROM - OPEN_UP_TO), 0), 1);
  return 1 - (1 - DARKEST) * enclosure * enclosure * (3 - 2 * enclosure);
}

export { skyTable, skyDug, skyPlaced, solids, skyLight };
