// Low-poly model builders for trees, items, doors and windows, and people. Plain arrays, no WebGL.
import { clamp, cross, dot, nrm, rnd3 } from './util/math.js';
import { TREE_KX, TREE_KY } from './world/gen.js';

const TWO_PI = 6.2832;

/**
 * A low-poly model being built: flat-shaded triangles in plain arrays, ready for upload. p holds 3 floats per
 * vertex; c and n 4 bytes each. The colour's alpha byte is ambient occlusion, from `ao(height)` (0 to 1), which
 * builders set to darken models toward the ground. The normal's 4th byte marks leaf geometry (set `leaf` to 1
 * while adding it), which the shader cuts out with the leaf texture.
 */
class Geo {
  constructor() {
    this.p = [];
    this.c = [];
    this.n = [];
    this.ao = () => 1;
    this.leaf = 0;
  }

  /**
   * Adds triangle A, B, C in colour `colour`. Builders don't have to care about winding: it is flipped if needed so
   * the triangle faces away from `centre`, the middle of the shape it belongs to.
   */
  tri(A, B, C, colour, centre) {
    let normal = nrm(cross([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]]));
    const outward = [(A[0] + B[0] + C[0]) / 3 - centre[0], (A[1] + B[1] + C[1]) / 3 - centre[1], (A[2] + B[2] + C[2]) / 3 - centre[2]];
    if (dot(normal, outward) < 0) {
      const swap = B;
      B = C;
      C = swap;
      normal = [-normal[0], -normal[1], -normal[2]];
    }
    for (const vertex of [A, B, C]) {
      this.p.push(vertex[0], vertex[1], vertex[2]);
      this.c.push(colour[0], colour[1], colour[2], Math.round(clamp(this.ao(vertex[1]), 0, 1) * 255));
      this.n.push(normal[0] * 127, normal[1] * 127, normal[2] * 127, this.leaf ? 127 : 0);
    }
  }

  /**
   * An upright truncated cone around (centreX, centreZ), from radius bottomRadius at y0 to topRadius at y1, with
   * `segments` sides turned by `rotation`. A top radius of 0 makes a cone. `capped` closes the ends.
   */
  frustum(centreX, centreZ, y0, y1, bottomRadius, topRadius, segments, colour, rotation = 0, capped = true) {
    const centre = [centreX, (y0 + y1) / 2, centreZ];
    const ring = (y, radius) =>
      Array.from({ length: segments }, (_, i) => {
        const angle = rotation + (i / segments) * TWO_PI;
        return [centreX + Math.cos(angle) * radius, y, centreZ + Math.sin(angle) * radius];
      });
    const bottom = ring(y0, bottomRadius);
    const top = ring(y1, topRadius);
    const topCentre = [centreX, y1, centreZ];
    const bottomCentre = [centreX, y0, centreZ];
    for (let i = 0; i < segments; i++) {
      const next = (i + 1) % segments;
      if (topRadius > 0) {
        this.tri(bottom[i], bottom[next], top[next], colour, centre);
        this.tri(bottom[i], top[next], top[i], colour, centre);
        if (capped) this.tri(top[i], top[next], topCentre, colour, centre);
      } else {
        this.tri(bottom[i], bottom[next], topCentre, colour, centre);
      }
      if (capped) this.tri(bottom[i], bottom[next], bottomCentre, colour, centre);
    }
  }

  /**
   * A lumpy ellipsoid centred on (centreX, centreY, centreZ) with radii radiusX, radiusY, radiusZ. Its vertices are
   * pushed in and out a little by `seed`, so no two blobs look the same.
   */
  blob(centreX, centreY, centreZ, radiusX, radiusY, radiusZ, colour, seed) {
    const centre = [centreX, centreY, centreZ];
    const RINGS = 4;
    const PER_RING = 7;
    const rows = [];
    for (let ringIndex = 0; ringIndex <= RINGS; ringIndex++) {
      const latitude = (Math.PI * ringIndex) / RINGS;
      const row = [];
      for (let s = 0; s < PER_RING; s++) {
        // every other ring is turned half a step, so the triangles interlock
        const longitude = (TWO_PI * (s + (ringIndex % 2) * 0.5)) / PER_RING;
        const isPole = ringIndex === 0 || ringIndex === RINGS;
        const jitter = isPole ? 1 : 0.84 + 0.32 * rnd3(ringIndex, s, seed, 77);
        row.push([
          centreX + Math.sin(latitude) * Math.cos(longitude) * radiusX * jitter,
          centreY + Math.cos(latitude) * radiusY * jitter,
          centreZ + Math.sin(latitude) * Math.sin(longitude) * radiusZ * jitter,
        ]);
      }
      rows.push(row);
    }
    for (let ringIndex = 0; ringIndex < RINGS; ringIndex++) {
      for (let s = 0; s < PER_RING; s++) {
        const next = (s + 1) % PER_RING;
        const upperLeft = rows[ringIndex][s];
        const upperRight = rows[ringIndex][next];
        const lowerLeft = rows[ringIndex + 1][s];
        const lowerRight = rows[ringIndex + 1][next];
        // at the poles all of a ring's points coincide, so one triangle of each quad would be empty
        if (ringIndex > 0) this.tri(upperLeft, upperRight, lowerLeft, colour, centre);
        if (ringIndex < RINGS - 1) this.tri(upperRight, lowerRight, lowerLeft, colour, centre);
      }
    }
  }

  /** An axis-aligned box from (x0, y0, z0) to (x1, y1, z1). */
  box(x0, y0, z0, x1, y1, z1, colour) {
    const centre = [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2];
    // corner i takes the high x, y and z when bits 1, 2 and 4 of i are set
    const corner = (i) => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
    for (const face of [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]]) {
      this.tri(corner(face[0]), corner(face[1]), corner(face[2]), colour, centre);
      this.tri(corner(face[0]), corner(face[2]), corner(face[3]), colour, centre);
    }
  }

  /** A log lying along x from x0 to x1, centred on (centreY, centreZ): bark around, cut wood on the ends. */
  horizontalLog(x0, x1, centreY, centreZ, radius, barkColour, endColour) {
    const centre = [(x0 + x1) / 2, centreY, centreZ];
    const SEGMENTS = 7;
    const ring = (x) =>
      Array.from({ length: SEGMENTS }, (_, i) => {
        const angle = (i / SEGMENTS) * TWO_PI;
        return [x, centreY + Math.cos(angle) * radius, centreZ + Math.sin(angle) * radius];
      });
    const start = ring(x0);
    const end = ring(x1);
    for (let i = 0; i < SEGMENTS; i++) {
      const next = (i + 1) % SEGMENTS;
      this.tri(start[i], start[next], end[next], barkColour, centre);
      this.tri(start[i], end[next], end[i], barkColour, centre);
      this.tri(start[i], start[next], [x0, centreY, centreZ], endColour, centre);
      this.tri(end[i], end[next], [x1, centreY, centreZ], endColour, centre);
    }
  }
}

/** An occlusion function rising from `darkest` at height `low` to 1 at height `high`. */
const occlusionRamp = (low, high, darkest = 0.5) => (y) => darkest + (1 - darkest) * clamp((y - low) / (high - low), 0, 1);
/** The darker colour used for a canopy's solid core. */
const coreColour = (colour) => colour.map((channel) => channel * 0.62);

// Canopies are built in three layers: a darker solid core, a leaf-textured shell and a slightly larger fluff shell.
// The shells are cut out by the leaf texture, so gaps show deeper leaves and the silhouette goes ragged.
// addLayer(scale, isCore) adds one layer at that scale.
function addCanopyLayers(model, addLayer) {
  model.leaf = 0;
  addLayer(0.8, true);
  model.leaf = 1;
  addLayer(1, false);
  addLayer(1.13, false);
  model.leaf = 0;
}

const PINE_TIERS = [
  // bottom, top, radius, colour
  [1.4, 4.6, 2.15, [34, 84, 52]],
  [3.0, 6.2, 1.7, [38, 92, 56]],
  [4.5, 7.6, 1.25, [42, 100, 60]],
  [5.9, 8.7, 0.78, [48, 108, 64]],
];
const OAK_BLOBS = [
  // centre x, y, z, radius x, y, z
  [0, 4.6, 0, 2.0, 1.5, 2.0],
  [1.15, 4.0, 0.45, 1.4, 1.1, 1.4],
  [-1.0, 4.1, -0.5, 1.5, 1.1, 1.5],
  [0.2, 5.5, -0.3, 1.3, 1.0, 1.3],
  [-0.45, 4.0, 1.15, 1.3, 1.0, 1.3],
  [0.6, 3.9, -1.15, 1.2, 0.9, 1.2],
];
const OAK_GREENS = [[68, 128, 48], [74, 136, 50], [62, 118, 44]];
const BIRCH_BLOBS = [
  [0, 5.3, 0, 1.2, 1.9, 1.2],
  [0.55, 4.4, 0.3, 1.0, 1.3, 1.0],
  [-0.5, 4.7, -0.25, 0.9, 1.3, 0.9],
  [0, 6.6, 0, 0.8, 1.0, 0.8],
];
const BIRCH_GREENS = [[132, 172, 66], [146, 182, 72]];
const BIRCH_BARK_RINGS = [0.9, 1.6, 2.5, 3.3, 4.2];
const OAK_BARK = [100, 72, 46];

/** A tree model: kind 0 pine, 1 oak, 2 birch; 3 is the pile of logs a felled tree leaves. */
function treeGeo(kind) {
  const model = new Geo();
  // where the canopy starts in the vertex list: everything after the trunk is narrowed by TREE_KX
  let canopyStart = 0;
  if (kind === 0) {
    model.ao = occlusionRamp(-0.3, 2, 0.7);
    model.frustum(0, 0, -0.3, 6.5, 0.26, 0.12, 6, [92, 66, 44]);
    canopyStart = model.p.length;
    // stacked cones; the larger layers are pulled in at the top so the shells don't poke above the core
    PINE_TIERS.forEach(([bottom, top, radius, colour], tier) => {
      model.ao = occlusionRamp(bottom, top, 0.45);
      addCanopyLayers(model, (scale, isCore) =>
        model.frustum(0, 0, bottom + (1 - scale) * 0.5, top - (1 - scale) * 1.2, radius * scale, 0, 8, isCore ? coreColour(colour) : colour, tier * 0.4 + (scale > 1 ? 0.39 : 0)),
      );
    });
  } else if (kind === 1) {
    model.ao = occlusionRamp(-0.3, 2, 0.7);
    model.frustum(0, 0, -0.3, 3.6, 0.36, 0.22, 7, OAK_BARK);
    model.frustum(0.1, 0, 2.4, 3.4, 0.12, 0.06, 5, OAK_BARK); // a branch
    canopyStart = model.p.length;
    model.ao = occlusionRamp(2.6, 6.4, 0.45);
    OAK_BLOBS.forEach((blob, i) => {
      const colour = OAK_GREENS[i % 3];
      addCanopyLayers(model, (scale, isCore) =>
        model.blob(blob[0], blob[1], blob[2], blob[3] * scale, blob[4] * scale, blob[5] * scale, isCore ? coreColour(colour) : colour, i + (scale > 1 ? 50 : 0)),
      );
    });
  } else if (kind === 2) {
    model.ao = occlusionRamp(-0.3, 2, 0.75);
    model.frustum(0, 0, -0.3, 5.7, 0.2, 0.13, 6, [226, 222, 210]);
    // the dark bands on birch bark
    for (const y of BIRCH_BARK_RINGS) model.frustum(0, 0, y, y + 0.11, 0.205, 0.2, 6, [52, 52, 50], 0, false);
    canopyStart = model.p.length;
    model.ao = occlusionRamp(3.4, 7.4, 0.45);
    BIRCH_BLOBS.forEach((blob, i) => {
      const colour = BIRCH_GREENS[i % 2];
      addCanopyLayers(model, (scale, isCore) =>
        model.blob(blob[0], blob[1], blob[2], blob[3] * scale, blob[4] * scale, blob[5] * scale, isCore ? coreColour(colour) : colour, i + 9 + (scale > 1 ? 50 : 0)),
      );
    });
  } else {
    // three logs, two side by side and one on top
    model.ao = occlusionRamp(0, 0.9, 0.6);
    for (const [centreY, centreZ] of [[0.24, -0.26], [0.24, 0.26], [0.66, 0]]) {
      model.horizontalLog(-1, 1, centreY, centreZ, 0.23, [96, 68, 42], [204, 168, 118]);
    }
    return model;
  }
  shrinkTree(model, canopyStart);
  return model;
}

/**
 * Scales a tree to its drawn size (TREE_KY tall, canopy TREE_KX wide; config/nature.json) and redoes the face
 * normals, which the uneven scaling changed.
 */
function shrinkTree(model, canopyStart) {
  const positions = model.p;
  for (let i = 0; i < positions.length; i += 3) {
    positions[i + 1] *= TREE_KY;
    if (i >= canopyStart) {
      positions[i] *= TREE_KX;
      positions[i + 2] *= TREE_KX;
    }
  }
  for (let t = 0; t < positions.length; t += 9) {
    const A = [positions[t], positions[t + 1], positions[t + 2]];
    const edge1 = [positions[t + 3] - A[0], positions[t + 4] - A[1], positions[t + 5] - A[2]];
    const edge2 = [positions[t + 6] - A[0], positions[t + 7] - A[1], positions[t + 8] - A[2]];
    const normal = nrm(cross(edge1, edge2));
    for (let vertex = 0; vertex < 3; vertex++) {
      const at = (t / 3 + vertex) * 4;
      model.n[at] = normal[0] * 127;
      model.n[at + 1] = normal[1] * 127;
      model.n[at + 2] = normal[2] * 127;
    }
  }
}

/** Stone on a stockpile: two courses of bricks. */
function brickGeo() {
  const model = new Geo();
  model.ao = (y) => 0.7 + 0.3 * clamp(y / 0.14, 0, 1);
  const greys = [[152, 150, 146], [138, 136, 133], [162, 159, 152], [130, 128, 126]];
  [[-0.36, -0.24], [0, -0.24], [-0.36, 0.01], [0, 0.01]].forEach(([x, z], i) => model.box(x + 0.01, 0, z, x + 0.35, 0.14, z + 0.23, greys[i]));
  return model;
}

// Doors, window frames and shutters are drawn turned and swung about a hinge, so each model has its hinge edge on
// the y axis and extends along +x, one cell (or half a cell, for a shutter) wide, centred on z = 0.
const DOOR_BOARDS = [[132, 92, 54], [122, 84, 50], [140, 98, 58]];
const DOOR_BATTEN = [108, 74, 44];
const DOOR_HANDLE = [60, 56, 52];
const DOOR_THICKNESS = 0.08;

/** A plank door: three upright boards held by two battens, with a handle on both faces. */
function doorGeo() {
  const model = new Geo();
  model.ao = (y) => 0.75 + 0.25 * clamp(y / 0.4, 0, 1);
  const half = DOOR_THICKNESS / 2;
  const BOARD = 0.32;
  for (let i = 0; i < 3; i++) model.box(0.02 + i * BOARD, 0, -half, 0.02 + (i + 1) * BOARD - 0.01, 0.98, half, DOOR_BOARDS[i]);
  for (const y of [0.2, 0.74]) {
    model.box(0.06, y, -half - 0.03, 0.92, y + 0.09, -half, DOOR_BATTEN);
    model.box(0.06, y, half, 0.92, y + 0.09, half + 0.03, DOOR_BATTEN);
  }
  model.box(0.82, 0.46, -half - 0.07, 0.88, 0.52, half + 0.07, DOOR_HANDLE);
  return model;
}

const FRAME_WOOD = [150, 110, 68];
const FRAME_SILL = [128, 92, 56];

/** A window frame filling a cell's opening: four sides, a sill sticking out a little, and a cross of glazing bars. */
function windowFrameGeo() {
  const model = new Geo();
  const DEPTH = 0.11;
  const SIDE = 0.1;
  model.box(0, 0, -DEPTH, 1, SIDE, DEPTH + 0.06, FRAME_SILL);
  model.box(0, 1 - SIDE, -DEPTH, 1, 1, DEPTH, FRAME_WOOD);
  model.box(0, SIDE, -DEPTH, SIDE, 1 - SIDE, DEPTH, FRAME_WOOD);
  model.box(1 - SIDE, SIDE, -DEPTH, 1, 1 - SIDE, DEPTH, FRAME_WOOD);
  model.box(0.475, SIDE, -0.025, 0.525, 1 - SIDE, 0.025, FRAME_WOOD);
  model.box(SIDE, 0.475, -0.025, 1 - SIDE, 0.525, 0.025, FRAME_WOOD);
  return model;
}

const SHUTTER_BOARDS = [[96, 120, 82], [88, 112, 76]];

/** One wooden shutter, half a window wide: two boards and a diagonal brace, painted green. */
function shutterGeo() {
  const model = new Geo();
  const half = 0.025;
  model.box(0.01, 0.02, -half, 0.245, 0.98, half, SHUTTER_BOARDS[0]);
  model.box(0.255, 0.02, -half, 0.49, 0.98, half, SHUTTER_BOARDS[1]);
  for (const y of [0.16, 0.76]) model.box(0.04, y, half, 0.46, y + 0.08, half + 0.025, [76, 98, 66]);
  return model;
}

/** A basket heaped with berries. */
function basketGeo() {
  const model = new Geo();
  model.ao = (y) => 0.65 + 0.35 * clamp(y / 0.3, 0, 1);
  model.frustum(0, 0, 0, 0.24, 0.2, 0.26, 8, [150, 108, 62], 0, true);
  model.frustum(0, 0, 0.24, 0.27, 0.27, 0.27, 8, [124, 88, 50], 0, false); // rim
  const berries = [[0, 0], [0.1, 0.06], [-0.1, 0.05], [0.04, -0.11], [-0.07, -0.08], [0.12, -0.06]];
  berries.forEach(([x, z], i) => model.blob(x, 0.27, z, 0.075, 0.06, 0.075, i % 3 ? [184, 28, 52] : [120, 30, 90], i + 40));
  return model;
}

// Two shades of each rock and ore, for the lumps of a heap.
const ROCK_COLOURS = {
  stone: [[132, 134, 138], [118, 120, 125]],
  coal: [[60, 60, 66], [44, 44, 50]],
  iron: [[178, 120, 90], [150, 100, 76]],
  gold: [[236, 190, 70], [214, 168, 52]],
};

/** The model of a loose item of `type`: a basket of berries, a pile of logs, or a heap of stone or ore. */
function itemGeo(type) {
  if (type === 'berries') return basketGeo();
  const model = new Geo();
  model.ao = (y) => 0.6 + 0.4 * clamp(y / 0.6, 0, 1);
  if (type === 'logs') return treeGeo(3);
  const colours = ROCK_COLOURS[type];
  if (type === 'stone') {
    model.blob(0, 0.3, 0, 0.42, 0.32, 0.38, colours[0], 3);
    model.blob(0.3, 0.18, 0.25, 0.22, 0.18, 0.2, colours[1], 4);
  } else {
    model.blob(-0.15, 0.2, 0, 0.24, 0.2, 0.22, colours[0], 5);
    model.blob(0.2, 0.18, 0.12, 0.2, 0.17, 0.2, colours[1], 6);
    model.blob(0, 0.18, -0.22, 0.18, 0.16, 0.18, colours[0], 7);
  }
  return model;
}

const HAIRS = ['short', 'long', 'ponytail', 'bun', 'spiky', 'buzz'];
const EYE_COLOUR = [30, 26, 26];
const SHOE_COLOUR = [38, 34, 32];
const HANDLE_COLOUR = [120, 84, 50];
const STEEL_COLOUR = [176, 180, 188];

/**
 * A person's model parts, from their look { skin, hair, shirt, pants, style }: body (with head and hair), legL,
 * legR, and four arms: armL (left, empty), armR (right, with an axe), armP (right, with a pick) and armE (right,
 * empty). Legs and arms hang from their joint at the origin so they can swing.
 */
function humanGeo(look) {
  const parts = {};
  parts.body = humanBody(look);
  parts.legL = humanLeg(look);
  parts.legR = humanLeg(look);
  parts.armL = humanArm(look, null);
  parts.armR = humanArm(look, 'axe');
  parts.armP = humanArm(look, 'pick');
  parts.armE = humanArm(look, null);
  return parts;
}

function humanBody(look) {
  const skin = look.skin;
  const hair = look.hair;
  const body = new Geo();
  body.ao = (y) => 0.82 + 0.18 * clamp(y, 0, 1);
  body.box(-0.19, 0.36, -0.12, 0.19, 0.72, 0.12, look.shirt);
  body.box(-0.19, 0.36, -0.125, 0.19, 0.42, 0.125, look.pants);
  // head, eyes and nose
  body.box(-0.17, 0.72, -0.16, 0.17, 1.04, 0.16, skin);
  body.box(-0.1, 0.86, 0.16, -0.05, 0.92, 0.17, EYE_COLOUR);
  body.box(0.05, 0.86, 0.16, 0.1, 0.92, 0.17, EYE_COLOUR);
  body.box(-0.03, 0.82, 0.16, 0.03, 0.86, 0.18, [skin[0] * 0.85, skin[1] * 0.8, skin[2] * 0.8]);
  addHair(body, look.style, hair, look.shirt);
  return body;
}

/** Hair: a cap over the head (cropped close for 'buzz'), plus the style's own pieces. */
function addHair(body, style, hair, tieColour) {
  if (style === 'buzz') {
    body.box(-0.18, 1.0, -0.17, 0.18, 1.065, 0.17, hair);
    body.box(-0.18, 0.82, -0.17, 0.18, 1.0, -0.13, hair);
  } else {
    body.box(-0.185, 0.96, -0.175, 0.185, 1.09, 0.175, hair); // top
    body.box(-0.185, 0.78, -0.175, 0.185, 0.96, -0.09, hair); // back
    body.box(-0.185, 0.9, -0.1, -0.17, 0.98, 0.08, hair); // sides
    body.box(0.17, 0.9, -0.1, 0.185, 0.98, 0.08, hair);
  }
  if (style === 'long') {
    body.box(-0.19, 0.5, -0.2, 0.19, 0.96, -0.1, hair);
    body.box(-0.2, 0.6, -0.17, -0.16, 0.98, 0.1, hair);
    body.box(0.16, 0.6, -0.17, 0.2, 0.98, 0.1, hair);
  }
  if (style === 'ponytail') {
    body.box(-0.055, 0.6, -0.3, 0.055, 0.96, -0.17, hair);
    body.box(-0.062, 0.9, -0.21, 0.062, 0.95, -0.165, tieColour);
  }
  if (style === 'bun') body.box(-0.09, 1.08, -0.11, 0.09, 1.22, 0.07, hair);
  if (style === 'spiky') {
    for (const [x, z] of [[0, 0], [0.1, 0.07], [-0.1, 0.07], [0.1, -0.08], [-0.1, -0.08], [0, -0.12]]) {
      body.frustum(x, z, 1.07, 1.2, 0.07, 0, 5, hair);
    }
  }
}

function humanLeg(look) {
  const leg = new Geo();
  leg.ao = () => 0.9;
  leg.box(-0.075, -0.3, -0.075, 0.075, 0, 0.075, look.pants);
  leg.box(-0.08, -0.36, -0.085, 0.08, -0.3, 0.12, SHOE_COLOUR);
  return leg;
}

/** An arm, holding `tool` ('axe', 'pick' or null) pointing forward. */
function humanArm(look, tool) {
  const arm = new Geo();
  arm.ao = () => 0.92;
  arm.box(-0.06, -0.24, -0.06, 0.06, 0, 0.06, look.shirt);
  arm.box(-0.055, -0.34, -0.055, 0.055, -0.24, 0.055, look.skin);
  if (tool) arm.box(-0.022, -0.34, -0.02, 0.022, -0.29, 0.5, HANDLE_COLOUR);
  if (tool === 'axe') arm.box(-0.028, -0.48, 0.36, 0.028, -0.24, 0.48, STEEL_COLOUR);
  if (tool === 'pick') {
    arm.box(-0.028, -0.58, 0.4, 0.028, -0.08, 0.47, STEEL_COLOUR);
    arm.box(-0.032, -0.36, 0.38, 0.032, -0.27, 0.49, [90, 90, 96]);
  }
  return arm;
}

export { Geo, treeGeo, brickGeo, basketGeo, itemGeo, doorGeo, windowFrameGeo, shutterGeo, HAIRS, humanGeo };
