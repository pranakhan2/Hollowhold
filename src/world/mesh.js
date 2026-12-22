// Chunk meshing: visible faces only, per-vertex ambient occlusion, flat colours.
//
// Each vertex carries four bytes of colour and four of normal, and two of those bytes are repurposed:
// - The normal's 4th byte is the face's material (block id; grass and snow sides count as dirt and stone), which
//   the shader's surface detail uses.
// - The colour's alpha byte is the corner's ambient occlusion (0 to 255).
// Water has no AO, so a water surface uses them differently: the alpha byte says which sides and corners touch the
// shore (bits: +x -x +z -z, then corners +x+z -x+z +x-z -x-z) for the shader's foam, and the normal's 4th byte says
// how open the water is (0 to 100: the share of water in the 5x5 around it), so foam stays thin on narrow rivers.
//
// Smoothing (config view.smoothing): the grid stays blocks, but the mesh's corners are eased toward their
// neighbours on the surface, so a one-block step is drawn as a slope and cliff edges are bevelled. It only changes
// what is drawn: which blocks exist, where people walk and what digging gives are untouched.
import { CFG } from '../config.js';
import { clamp, hash3 } from '../util/math.js';
import { AIR, BEDROCK, BRICK, COL, DIRT, GRASS, H, OP, SIDE, SNOW, STONE, WATER } from './blocks.js';
import { skyLight } from './light.js';

/**
 * The six face directions. axis (0 x, 1 y, 2 z) and sign give the normal; u and v are the two axes across the
 * face; corners lists the four corners in (u, v) steps, wound so the face points outward.
 */
const FACES = [];
for (let axis = 0; axis < 3; axis++) {
  for (const sign of [1, -1]) {
    const normal = [0, 0, 0];
    normal[axis] = sign;
    FACES.push({
      index: FACES.length,
      axis,
      sign,
      u: (axis + 1) % 3,
      v: (axis + 2) % 3,
      normal,
      corners: sign > 0 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[0, 0], [0, 1], [1, 1], [1, 0]],
    });
  }
}

/**
 * A growable vertex buffer: positions p (3 floats per vertex), colours c and normals n (4 bytes each), triangle
 * indices i, and the counts nv (vertices) and ni (indices) in use. Faces are quads: 4 vertices, 6 indices.
 */
class Buf {
  constructor() {
    this.cap = 1 << 12;
    this.nv = 0;
    this.ni = 0;
    this.p = new Float32Array(this.cap * 3);
    this.c = new Uint8Array(this.cap * 4);
    this.n = new Int8Array(this.cap * 4);
    this.i = new Uint32Array(this.cap * 1.5);
  }

  /** Makes room for one more quad, doubling every array when full. */
  ensure() {
    if (this.nv + 4 <= this.cap) return;
    const capacity = this.cap * 2;
    const grow = (array, perVertex) => {
      const bigger = new array.constructor(capacity * perVertex);
      bigger.set(array);
      return bigger;
    };
    this.p = grow(this.p, 3);
    this.c = grow(this.c, 4);
    this.n = grow(this.n, 4);
    this.i = grow(this.i, 1.5);
    this.cap = capacity;
  }
}

// How far corners move toward their neighbours on the surface: 0 keeps the blocks square; 1 melts a one-block step
// into an even ramp two blocks long. In between, steps become slopes but single blocks and holes still read.
const SMOOTHING = clamp(CFG.view.smoothing?.strength ?? 0, 0, 1);
// A corner that touches water or anything built stays square: water surfaces must meet their banks, and walls,
// floors and the doors and windows set in them should stay crisp.
const KEEPS_SQUARE = -1;

/**
 * What smoothing does to a corner depends only on which of the eight blocks around it are solid, so it is worked
 * out once for all 256 cases. A case is a bit mask: bit (dx + 2 * dy + 4 * dz) is the block on the low (0) or high
 * (1) side of the corner along each axis.
 *
 * CORNER_SHIFT[mask * 3..] is how far the corner moves: toward the neighbouring corners that are also on the surface
 * (a grid edge is on the surface when the four blocks around it are part solid, part not). On flat ground and flat
 * walls the neighbours balance and nothing moves; a convex edge is pulled into the ground and a concave one pushed
 * out, which turns a step into a slope and straightens the zigzag of a diagonal bank. The pulls are summed and
 * halved, so at full strength a corner on a zigzag line lands midway between its two neighbours along it.
 * CORNER_NORMAL[mask * 3..] is the direction away from the solid blocks, for shading the moved corners smoothly.
 */
const CORNER_SHIFT = new Float32Array(256 * 3);
const CORNER_NORMAL = new Float32Array(256 * 3);
for (let mask = 0; mask < 256; mask++) {
  const shift = [0, 0, 0];
  const away = [0, 0, 0];
  for (let axis = 0; axis < 3; axis++) {
    for (let side = 0; side < 2; side++) {
      // the four blocks around the grid edge that leaves the corner along this axis, on this side
      let solidAroundEdge = 0;
      for (let cell = 0; cell < 8; cell++) {
        if (((cell >> axis) & 1) === side && (mask >> cell) & 1) solidAroundEdge++;
      }
      if (solidAroundEdge > 0 && solidAroundEdge < 4) {
        shift[axis] += side ? 1 : -1;
      }
    }
  }
  for (let cell = 0; cell < 8; cell++) {
    const sign = (mask >> cell) & 1 ? -1 : 1;
    for (let axis = 0; axis < 3; axis++) away[axis] += sign * ((cell >> axis) & 1 ? 1 : -1);
  }
  const length = Math.hypot(away[0], away[1], away[2]);
  for (let axis = 0; axis < 3; axis++) {
    CORNER_SHIFT[mask * 3 + axis] = (shift[axis] / 2) * SMOOTHING;
    CORNER_NORMAL[mask * 3 + axis] = length ? away[axis] / length : 0;
  }
}

// The solid-block mask around each corner (or KEEPS_SQUARE), cached per mesh call like the sky light below.
let cornerMasks = new Int16Array(0);
let cornerStamps = new Uint32Array(0);

// Sky light per corner is the slow part of meshing, and neighbouring faces share corners, so it is cached. One
// cache is reused by every mesh call; each entry is stamped with the call that filled it, so it never needs clearing.
let skyValues = new Float32Array(0);
let skyStamps = new Uint32Array(0);
let meshCallNumber = 0;
function skyCache(size) {
  if (skyValues.length < size) {
    skyValues = new Float32Array(size);
    skyStamps = new Uint32Array(size);
  }
  return skyValues;
}

// The eight neighbours checked for shore, in the order of the shore mask's bits.
const SHORE_NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
// How high a water surface sits in its block, so it shows a little below the bank.
const WATER_SURFACE = 0.88;
// A slight per-block tint (±2.5%); kept small so the shader's world-space detail runs across blocks without seams.
const TINT_RANGE = 0.05;

/**
 * Meshes the columns x0..x1-1, z0..z1-1 up to the cut level. Returns { O, Wt, faces }: the opaque buffer, the water
 * buffer, and the number of faces.
 *
 * With ghost true it instead meshes only the solid blocks above the cut level, as the full world sees them, for the
 * see-through overlay.
 */
function mesh(W, cut, x0, z0, x1, z1, ghost) {
  const { vox, N, hm, shade } = W;
  const top = ghost ? H - 1 : Math.min(cut, H - 1);
  // blocks above the top meshed layer count as air, so the cut shows its insides; below the world is bedrock
  const blockAt = (x, y, z) => (x < 0 || z < 0 || x >= N || z >= N || y > top ? AIR : y < 0 ? BEDROCK : vox[x + N * (z + N * y)]);
  const solidAt = (cell) => OP[blockAt(cell[0], cell[1], cell[2])];

  const opaque = new Buf();
  const water = new Buf();
  // scratch vectors, reused for every vertex
  const corner = [0, 0, 0];
  const inFront = [0, 0, 0];
  const probe = [0, 0, 0];
  const cornerAO = [0, 0, 0, 0];
  const cornerMask = [0, 0, 0, 0];

  // sky visibility (world/light.js), cached per corner and face direction; the ghost overlay doesn't use it
  const width = x1 - x0 + 1;
  const depth = z1 - z0 + 1;
  const skyCached = ghost ? null : skyCache(width * depth * (H + 1) * 6);
  const callNumber = ++meshCallNumber;
  function sky(x, y, z, axis, sign, faceIndex) {
    const key = faceIndex + 6 * (x - x0 + width * (z - z0 + depth * y));
    if (skyStamps[key] === callNumber) return skyValues[key];
    skyStamps[key] = callNumber;
    return (skyValues[key] = skyLight(W, x, y, z, axis, sign));
  }

  // smoothing: the mask of solid blocks around a corner, cached because up to twelve faces share a corner
  const cornersPerLayer = width * depth;
  if (cornerMasks.length < cornersPerLayer * (H + 1)) {
    cornerMasks = new Int16Array(cornersPerLayer * (H + 1));
    cornerStamps = new Uint32Array(cornersPerLayer * (H + 1));
  }
  function solidAround(x, y, z) {
    const key = x - x0 + width * (z - z0 + depth * y);
    if (cornerStamps[key] === callNumber) return cornerMasks[key];
    cornerStamps[key] = callNumber;
    let mask = 0;
    for (let cell = 0; cell < 8; cell++) {
      const block = blockAt(x - 1 + (cell & 1), y - 1 + ((cell >> 1) & 1), z - 1 + ((cell >> 2) & 1));
      if (block === WATER || block >= BRICK) return (cornerMasks[key] = KEEPS_SQUARE);
      if (OP[block]) mask |= 1 << cell;
    }
    return (cornerMasks[key] = mask);
  }
  /** Whether smoothing moves the corner with this mask. */
  const moves = (mask) => mask > 0 && (CORNER_SHIFT[mask * 3] !== 0 || CORNER_SHIFT[mask * 3 + 1] !== 0 || CORNER_SHIFT[mask * 3 + 2] !== 0);

  /** The share of water in the 5x5 around (x, z) at height y, 0 to 100; off the map counts as water. */
  function openness(x, y, z) {
    let waterCount = 0;
    for (let dz = -2; dz <= 2; dz++) {
      for (let dx = -2; dx <= 2; dx++) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= N || nz >= N || vox[nx + N * (nz + N * y)] === WATER) waterCount++;
      }
    }
    return waterCount * 4;
  }

  /** Which of the eight neighbours at the water's own level are shore (not water); the map edge isn't shore. */
  function shoreMask(x, y, z) {
    let mask = 0;
    for (let k = 0; k < 8; k++) {
      const nx = x + SHORE_NEIGHBOURS[k][0];
      const nz = z + SHORE_NEIGHBOURS[k][1];
      if (nx >= 0 && nz >= 0 && nx < N && nz < N && vox[nx + N * (nz + N * y)] !== WATER) mask |= 1 << k;
    }
    return mask;
  }

  /** The material id the shader shades a face with: grass and snow show their soil on the sides. */
  function faceMaterial(block, isTopFace) {
    if (isTopFace) return block;
    if (block === GRASS) return DIRT;
    if (block === SNOW) return STONE;
    return block;
  }

  /**
   * Ambient occlusion at one corner, 0 (dark) to 3 (open): from the two side blocks and the corner block in front
   * of the face. Two solid sides make it fully dark whatever the corner block is.
   */
  function cornerOcclusion(x, y, z, face, cornerU, cornerV) {
    const { u, v, normal } = face;
    inFront[0] = x + normal[0];
    inFront[1] = y + normal[1];
    inFront[2] = z + normal[2];
    const stepU = cornerU ? 1 : -1;
    const stepV = cornerV ? 1 : -1;
    probe[0] = inFront[0];
    probe[1] = inFront[1];
    probe[2] = inFront[2];
    probe[u] += stepU;
    const side1 = solidAt(probe);
    probe[0] = inFront[0];
    probe[1] = inFront[1];
    probe[2] = inFront[2];
    probe[v] += stepV;
    const side2 = solidAt(probe);
    probe[u] += stepU;
    const diagonal = solidAt(probe);
    return side1 && side2 ? 0 : 3 - side1 - side2 - diagonal;
  }

  /** Adds one face of block `block` at (x, y, z). `lowered` drops a water surface below the bank. */
  function addFace(buffer, face, x, y, z, block, isWater, lowered) {
    buffer.ensure();
    const { axis, sign, u, v, normal, corners } = face;
    const firstVertex = buffer.nv;
    const isTopFace = axis === 1 && sign > 0;
    const isWaterSurface = isWater && isTopFace;
    const shore = isWaterSurface ? shoreMask(x, y, z) : -1;

    // smoothing: look up each corner, and see whether the turf carries on down this side face, so that slopes
    // and the brows of banks are grass (or snow) rather than stripes of soil. It does on the surface block when both
    // upper corners were rounded over, and on the soil block under it when the whole face lies in a slope.
    const smoothed = SMOOTHING > 0 && !isWater;
    let movedCorners = 0;
    let roundedUpperCorners = 0;
    for (let k = 0; k < 4; k++) {
      corner[0] = x;
      corner[1] = y;
      corner[2] = z;
      corner[axis] += sign > 0 ? 1 : 0;
      corner[u] += corners[k][0];
      corner[v] += corners[k][1];
      const mask = smoothed ? solidAround(corner[0], corner[1], corner[2]) : KEEPS_SQUARE;
      cornerMask[k] = mask;
      if (!moves(mask)) continue;
      movedCorners++;
      if (corner[1] > y && CORNER_NORMAL[mask * 3 + 1] > 0) roundedUpperCorners++;
    }
    let surfaceBlock = block;
    let turfed = false;
    if (axis !== 1 && roundedUpperCorners === 2) {
      const above = blockAt(x, y + 1, z);
      if (!OP[above]) turfed = true;
      else if (movedCorners === 4 && (above === GRASS || above === SNOW) && !OP[blockAt(x, y + 2, z)]) {
        turfed = true;
        surfaceBlock = above;
      }
    }
    const topColour = COL[surfaceBlock];
    const sideColour = SIDE[surfaceBlock];
    const material = isWaterSurface ? openness(x, y, z) : faceMaterial(surfaceBlock, isTopFace || turfed);

    let tint = 1 + ((hash3(x, y, z, 0) & 255) / 255 - 0.5) * TINT_RANGE;
    if (shade && isTopFace && y === hm[x + N * z]) tint *= shade[x + N * z];

    for (let k = 0; k < 4; k++) {
      const cornerU = corners[k][0];
      const cornerV = corners[k][1];
      corner[0] = x;
      corner[1] = y;
      corner[2] = z;
      corner[axis] += sign > 0 ? 1 : 0;
      corner[u] += cornerU;
      corner[v] += cornerV;

      const ao = isWater ? 3 : cornerOcclusion(x, y, z, face, cornerU, cornerV);
      cornerAO[k] = ao;
      const skyFactor = skyCached && !isWater ? sky(corner[0], corner[1], corner[2], axis, sign, face.index) : 1;
      // top faces use the top colour, bottoms the side colour; on side faces the upper edge takes the top colour,
      // so grass shades into dirt down the side
      const colour = turfed ? topColour : axis === 1 ? (sign > 0 ? topColour : sideColour) : corner[1] > y ? topColour : sideColour;

      // a moved corner is shaded by the lie of the land around it rather than by its face, so slopes look round
      const mask = cornerMask[k];
      const moved = moves(mask);
      const shiftX = moved ? CORNER_SHIFT[mask * 3] : 0;
      const shiftY = moved ? CORNER_SHIFT[mask * 3 + 1] : 0;
      const shiftZ = moved ? CORNER_SHIFT[mask * 3 + 2] : 0;
      const rounded = moved && (CORNER_NORMAL[mask * 3] !== 0 || CORNER_NORMAL[mask * 3 + 1] !== 0 || CORNER_NORMAL[mask * 3 + 2] !== 0);
      const normalX = rounded ? CORNER_NORMAL[mask * 3] : normal[0];
      const normalY = rounded ? CORNER_NORMAL[mask * 3 + 1] : normal[1];
      const normalZ = rounded ? CORNER_NORMAL[mask * 3 + 2] : normal[2];

      const vertex = buffer.nv;
      buffer.p[vertex * 3] = corner[0] + shiftX;
      buffer.p[vertex * 3 + 1] = isWater && lowered && corner[1] > y ? y + WATER_SURFACE : corner[1] + shiftY;
      buffer.p[vertex * 3 + 2] = corner[2] + shiftZ;
      buffer.c[vertex * 4] = clamp(colour[0] * tint * skyFactor, 0, 255);
      buffer.c[vertex * 4 + 1] = clamp(colour[1] * tint * skyFactor, 0, 255);
      buffer.c[vertex * 4 + 2] = clamp(colour[2] * tint * skyFactor, 0, 255);
      // a moved corner sits on a slope, not in a square crease, so it keeps only a third of its shadow
      buffer.c[vertex * 4 + 3] = shore >= 0 ? shore : moved ? (ao + 6) * (85 / 3) : ao * 85;
      buffer.n[vertex * 4] = normalX * 127;
      buffer.n[vertex * 4 + 1] = normalY * 127;
      buffer.n[vertex * 4 + 2] = normalZ * 127;
      buffer.n[vertex * 4 + 3] = material;
      buffer.nv++;
    }

    // split the quad along the diagonal that keeps the AO gradient smooth
    const indices = buffer.i;
    const at = buffer.ni;
    if (cornerAO[0] + cornerAO[2] < cornerAO[1] + cornerAO[3]) {
      indices[at] = firstVertex + 1;
      indices[at + 1] = firstVertex + 2;
      indices[at + 2] = firstVertex + 3;
      indices[at + 3] = firstVertex + 1;
      indices[at + 4] = firstVertex + 3;
      indices[at + 5] = firstVertex;
    } else {
      indices[at] = firstVertex;
      indices[at + 1] = firstVertex + 1;
      indices[at + 2] = firstVertex + 2;
      indices[at + 3] = firstVertex;
      indices[at + 4] = firstVertex + 2;
      indices[at + 5] = firstVertex + 3;
    }
    buffer.ni += 6;
  }

  const firstLayer = ghost ? Math.min(cut, H - 1) + 1 : 0;
  for (let y = firstLayer; y <= top; y++) {
    for (let z = z0; z < z1; z++) {
      for (let x = x0; x < x1; x++) {
        const block = vox[x + N * (z + N * y)];
        if (!block || (ghost && block === WATER)) continue;
        const isWater = block === WATER;
        if (!isWater && !OP[block]) continue; // doors and windows are drawn as models
        for (let f = 0; f < 6; f++) {
          const face = FACES[f];
          const neighbour = blockAt(x + face.normal[0], y + face.normal[1], z + face.normal[2]);
          // solid faces show against anything see-through; water faces against anything but water and solids
          if (isWater ? neighbour === WATER || OP[neighbour] : OP[neighbour]) continue;
          const lowered = isWater && blockAt(x, y + 1, z) !== WATER;
          addFace(isWater ? water : opaque, face, x, y, z, block, isWater, lowered);
        }
      }
    }
  }
  return { O: opaque, Wt: water, faces: (opaque.nv + water.nv) / 4 };
}

export { mesh };
