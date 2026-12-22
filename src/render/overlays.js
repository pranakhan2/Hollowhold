// Bushes and flat overlays: dig and build marks, stockpile tiles, shadows under people, selection and drag boxes.
// The overlays are three.js meshes and lines in plain see-through colours (three's own basic materials), drawn
// after the opaque world and pulled slightly toward the camera so they sit on the surfaces they mark without
// flickering. Each rebuild replaces one overlay's vertices; frame.js decides which are shown.
import { W, cut, vis } from '../game/state.js';
import { Geo } from '../models.js';
import { clamp } from '../util/math.js';
import { H, OP } from '../world/blocks.js';
import { ORDER, SEE_THROUGH, THREE, bushBare, bushRipe, world } from './scene.js';

/** A see-through flat colour; `onSurface` pulls it toward the camera so it doesn't flicker against the block under it. */
function flatMaterial(colour, opacity, { bothSides = false, onSurface = false } = {}) {
  return new THREE.MeshBasicMaterial({
    color: new THREE.Color().setRGB(colour[0], colour[1], colour[2]),
    ...SEE_THROUGH,
    opacity,
    depthWrite: false,
    side: bothSides ? THREE.DoubleSide : THREE.FrontSide,
    polygonOffset: onSurface,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
}

const lineMaterial = (colour) => new THREE.LineBasicMaterial({ color: new THREE.Color().setRGB(colour[0], colour[1], colour[2]), ...SEE_THROUGH, depthWrite: false });

const NO_VERTICES = new THREE.BufferGeometry();

/**
 * One overlay: triangles or line segments whose vertices set() replaces. It is drawn when it has vertices and
 * show() hasn't hidden it.
 */
class Overlay {
  constructor(material, order, asLines = false) {
    this.object = asLines ? new THREE.LineSegments(NO_VERTICES, material) : new THREE.Mesh(NO_VERTICES, material);
    this.object.renderOrder = order;
    this.object.frustumCulled = false;
    this.object.matrixAutoUpdate = false;
    this.object.visible = false;
    this.material = material;
    this.wanted = true;
    world.add(this.object);
  }

  /** Replaces the overlay's vertices with `vertices` (x, y, z, ...). */
  set(vertices) {
    if (this.object.geometry !== NO_VERTICES) this.object.geometry.dispose();
    if (vertices.length) {
      this.object.geometry = new THREE.BufferGeometry();
      this.object.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices), 3));
    } else {
      this.object.geometry = NO_VERTICES;
    }
    this.refresh();
  }

  clear() {
    this.set([]);
  }

  /** Whether the overlay should be drawn at the moment (it still needs vertices to appear). */
  show(wanted) {
    this.wanted = wanted;
    this.refresh();
  }

  refresh() {
    this.object.visible = this.wanted && this.object.geometry !== NO_VERTICES;
  }
}

const BUILD_MARK_COLOUR = [0.3, 0.62, 1]; // blue, like a blueprint
const SELECTION_COLOUR = [1, 0.55, 0.2];

const slotV = new Overlay(flatMaterial([0.95, 0.72, 0.35], 0.5, { onSurface: true }), ORDER.stockpiles); // stockpile tiles
const desV = new Overlay(flatMaterial([1, 0.45, 0.12], 0.42, { bothSides: true, onSurface: true }), ORDER.digMarks); // blocks marked for digging
const buildV = new Overlay(flatMaterial(BUILD_MARK_COLOUR, 0.14, { bothSides: true, onSurface: true }), ORDER.buildMarks); // cells marked for building
const lineV = new Overlay(lineMaterial(SELECTION_COLOUR), ORDER.selection, true); // selection box
const prevF = new Overlay(flatMaterial([1, 1, 1], 0.2, { bothSides: true }), ORDER.dragFill); // fill of the region being dragged
const prevV = new Overlay(lineMaterial([1, 1, 1]), ORDER.dragOutline, true); // its outline

/** Sets the colour of the region being dragged, which follows the tool in use. */
function setDragColour(colour) {
  prevF.material.color.setRGB(colour[0], colour[1], colour[2]);
}

// A flat disc of 14 segments, just above the floor: the shadow under each person, and the ring under the followed one.
const discGeometry = new THREE.CircleGeometry(0.42, 14).rotateX(-Math.PI / 2).translate(0, 0.03, 0);
const shadowMaterial = flatMaterial([0, 0, 0], 0.3, { bothSides: true, onSurface: true });
const shadows = [];

function makeDisc(material, order) {
  const disc = new THREE.Mesh(discGeometry, material);
  disc.renderOrder = order;
  disc.visible = false;
  world.add(disc);
  return disc;
}
const followRing = makeDisc(flatMaterial(SELECTION_COLOUR, 0.55, { bothSides: true, onSurface: true }), ORDER.followRing);
followRing.scale.setScalar(1.35);

/** Puts a shadow on the floor under each of `people` (anything with px, py, pz), and hides the rest. */
function placeShadows(people) {
  while (shadows.length < people.length) shadows.push(makeDisc(shadowMaterial, ORDER.shadows));
  shadows.forEach((shadow, index) => {
    const person = people[index];
    shadow.visible = !!person;
    if (person) shadow.position.set(person.px, Math.round(person.py), person.pz);
  });
}

/** Puts the ring under `person`, or hides it when there is nobody to mark. */
function placeFollowRing(person) {
  followRing.visible = !!person;
  if (person) followRing.position.set(person.px, Math.round(person.py) + 0.01, person.pz);
}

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
  bushRipe.set(ripe);
  bushBare.set(bare);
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

/** Replaces overlay `target`'s vertices with `vertices` (x, y, z, ...). */
function setFlat(target, vertices) {
  target.set(vertices);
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

export { slotV, desV, buildV, lineV, prevF, prevV, setDragColour, placeShadows, placeFollowRing, rebuildBushes, rebuildMarks, rebuildSlots, setFlat, boxLines, boxFill };
