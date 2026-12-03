// Chunk meshing: visible faces only, per-vertex ambient occlusion, flat colours.
//
// Each vertex carries four bytes of colour and four of normal, and two of those bytes are repurposed:
// - The normal's 4th byte is the face's material (block id; grass and snow sides count as dirt and stone), which
//   the shader's surface detail uses.
// - The colour's alpha byte is the corner's ambient occlusion (0 to 255).
// Water has no AO, so a water surface uses them differently: the alpha byte says which sides and corners touch the
// shore (bits: +x -x +z -z, then corners +x+z -x+z +x-z -x-z) for the shader's foam, and the normal's 4th byte says
// how open the water is (0 to 100: the share of water in the 5x5 around it), so foam stays thin on narrow rivers.
import { clamp, hash3 } from '../util/math.js';
import { AIR, BEDROCK, COL, DIRT, GRASS, H, OP, SIDE, SNOW, STONE, WATER } from './blocks.js';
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
    const topColour = COL[block];
    const sideColour = SIDE[block];
    const isTopFace = axis === 1 && sign > 0;
    const isWaterSurface = isWater && isTopFace;
    const shore = isWaterSurface ? shoreMask(x, y, z) : -1;
    const material = isWaterSurface ? openness(x, y, z) : faceMaterial(block, isTopFace);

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
      const colour = axis === 1 ? (sign > 0 ? topColour : sideColour) : corner[1] > y ? topColour : sideColour;

      const vertex = buffer.nv;
      buffer.p[vertex * 3] = corner[0];
      buffer.p[vertex * 3 + 1] = isWater && lowered && corner[1] > y ? y + WATER_SURFACE : corner[1];
      buffer.p[vertex * 3 + 2] = corner[2];
      buffer.c[vertex * 4] = clamp(colour[0] * tint * skyFactor, 0, 255);
      buffer.c[vertex * 4 + 1] = clamp(colour[1] * tint * skyFactor, 0, 255);
      buffer.c[vertex * 4 + 2] = clamp(colour[2] * tint * skyFactor, 0, 255);
      buffer.c[vertex * 4 + 3] = shore >= 0 ? shore : ao * 85;
      buffer.n[vertex * 4] = normal[0] * 127;
      buffer.n[vertex * 4 + 1] = normal[1] * 127;
      buffer.n[vertex * 4 + 2] = normal[2] * 127;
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
