// The three.js scene: the renderer, the camera, the world material and the kinds of mesh everything is drawn with.
//
// three.js owns the WebGL state, the draw order, frustum culling and the buffers. What is still Hollowhold's own is
// the shader (render/shaders.js), wrapped here as a material, and the vertex layout it reads:
//   position (3 floats), aC colour (4 bytes, alpha is AO), aN normal (4 bytes, the 4th is a flag or material),
//   and for instanced models aI (x, y, z, scale) and aJ (turn, tilt, fall direction, tint).
//
// Draw order is set with renderOrder (ORDER below): the sky first, then the opaque world, then the see-through
// overlays, the water, and last the ghost of the terrain above the cut level.
import { CFG } from '../config.js';
import { basketGeo, brickGeo, doorGeo, itemGeo, shutterGeo, treeGeo, windowFrameGeo } from '../models.js';
import { $ } from '../ui/dom.js';
import { mulberry, smooth } from '../util/math.js';
import { H } from '../world/blocks.js';
import { noiseVolume } from '../world/noise.js';
import { FS, VS } from './shaders.js';
import * as THREE from './three.js';

const cv = $('c');
// The canvas keeps an alpha channel, as it always has: see SEE_THROUGH below.
const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: true });
// Colours are written as the shaders and the config give them, with no colour-space conversion on the way out.
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5000);

/** Everything in the world hangs off this group, so it can be hidden until a world exists. */
const world = new THREE.Group();
world.visible = false;
scene.add(world);

/**
 * Material settings for everything see-through (water, the ghost, overlays). The blend is applied to the alpha
 * channel as well as the colour, which leaves the canvas itself slightly see-through there, so a little of the
 * page's sky-coloured background shows: water at 80% is lightened by about a sixth of it. The game's look was
 * tuned with that in place before it moved to three.js, so it is kept, on purpose now.
 */
const SEE_THROUGH = {
  transparent: true,
  blending: THREE.CustomBlending,
  blendSrc: THREE.SrcAlphaFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
};

/** renderOrder for each layer; three.js draws lower numbers first within the opaque and the see-through lists. */
const ORDER = {
  sky: -1,
  terrain: 0,
  models: 1,
  stockpiles: 10,
  digMarks: 11,
  buildMarks: 12,
  shadows: 13,
  followRing: 14,
  selection: 15,
  dragFill: 16,
  dragOutline: 17,
  water: 20,
  ghostDepth: 30,
  ghost: 31,
};

// A tileable 3D noise cube for the whole session: terrain surface detail, water ripples and the sky's clouds.
const NOISE_SIZE = 32;
const noiseTexture = new THREE.Data3DTexture(noiseVolume(NOISE_SIZE, mulberry(7)), NOISE_SIZE, NOISE_SIZE, NOISE_SIZE);
noiseTexture.format = THREE.RedFormat;
noiseTexture.type = THREE.UnsignedByteType;
noiseTexture.minFilter = THREE.LinearMipmapLinearFilter;
noiseTexture.magFilter = THREE.LinearFilter;
noiseTexture.wrapS = noiseTexture.wrapT = noiseTexture.wrapR = THREE.RepeatWrapping;
noiseTexture.generateMipmaps = true;
noiseTexture.unpackAlignment = 1;
noiseTexture.needsUpdate = true;

/**
 * Uniforms every world material shares, as the same { value } objects: the frame loop sets each once per frame
 * and every material sees it. uT time, uEye camera position, uSun and uFog from the sky, uFogN and uFogF where
 * fog starts and ends, uChar and uNC the people foliage is cleared for, uCut the cut level, uNz the noise cube.
 */
const shared = {
  uT: { value: 0 },
  uEye: { value: [0, 0, 0] },
  uSun: { value: [0, 1, 0] },
  uFog: { value: [1, 1, 1] },
  uFogN: { value: 100 },
  uFogF: { value: 400 },
  uChar: { value: new Float32Array(12) },
  uNC: { value: 0 },
  uCut: { value: 0 },
  uNz: { value: noiseTexture },
};

/**
 * A material that draws with the world shader. `uniforms` overrides the per-material switches (all off by default:
 * uTer terrain detail, uWater, uTex and uTexK and uS for cut-out leaves, uFade, uGhost; uAlpha is the opacity).
 * `instanced` is for models placed by per-instance data. Anything else is a three.js material setting.
 */
function worldMaterial({ uniforms = {}, instanced = false, ...settings } = {}) {
  const own = { uTer: 0, uWater: 0, uAlpha: 1, uFade: 0, uTex: 0, uTexK: 1, uGhost: 0, uS: null, ...uniforms };
  const ownUniforms = Object.fromEntries(Object.entries(own).map(([name, value]) => [name, { value }]));
  return new THREE.RawShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: VS,
    fragmentShader: FS,
    defines: instanced ? { INSTANCED: 1 } : {},
    uniforms: { ...shared, ...ownUniforms },
    ...settings,
  });
}

/** A geometry from a model (models.js Geo): plain triangles with the three standard attributes. */
function geometryFrom(model, geometry = new THREE.BufferGeometry()) {
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(model.p), 3));
  geometry.setAttribute('aC', new THREE.BufferAttribute(new Uint8Array(model.c), 4, true));
  geometry.setAttribute('aN', new THREE.BufferAttribute(new Int8Array(model.n), 4, true));
  return geometry;
}

/** Lets go of an attribute's array once it is on the GPU; chunk meshes are never read back, and phones are short of memory. */
function freeAfterUpload(attribute) {
  attribute.onUpload(function () {
    this.array = null;
  });
  return attribute;
}

const EMPTY_GEOMETRY = new THREE.BufferGeometry();

/**
 * One layer of a terrain chunk (opaque blocks, water, or the ghost above the cut): a mesh per material, all on one
 * geometry that set() replaces whenever the chunk is remeshed. The ghost has two materials, one per pass.
 */
class ChunkMesh {
  /** `layers` is a list of { material, order }; (x0, z0) and `size` are the chunk's columns, for frustum culling. */
  constructor(layers, x0, z0, size, parent = world) {
    // the sphere around the chunk's whole column of blocks, with a block to spare for water bobbing and smoothing
    const centre = new THREE.Vector3(x0 + size / 2, H / 2, z0 + size / 2);
    this.bounds = new THREE.Sphere(centre, Math.hypot(size / 2 + 1, H / 2 + 1, size / 2 + 1));
    this.count = 0;
    this.meshes = layers.map(({ material, order }) => {
      const mesh = new THREE.Mesh(EMPTY_GEOMETRY, material);
      mesh.renderOrder = order;
      mesh.visible = false;
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
      return mesh;
    });
  }

  /** Shows the contents of a mesher buffer (world/mesh.js Buf). */
  set(buffer) {
    this.clear();
    this.count = buffer.ni;
    if (!buffer.ni) return;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', freeAfterUpload(new THREE.BufferAttribute(buffer.p.subarray(0, buffer.nv * 3), 3)));
    geometry.setAttribute('aC', freeAfterUpload(new THREE.BufferAttribute(buffer.c.subarray(0, buffer.nv * 4), 4, true)));
    geometry.setAttribute('aN', freeAfterUpload(new THREE.BufferAttribute(buffer.n.subarray(0, buffer.nv * 4), 4, true)));
    geometry.setIndex(freeAfterUpload(new THREE.BufferAttribute(buffer.i.subarray(0, buffer.ni), 1)));
    geometry.boundingSphere = this.bounds;
    for (const mesh of this.meshes) {
      mesh.geometry = geometry;
      mesh.visible = true;
    }
  }

  /** Empties the layer and frees its buffers. */
  clear() {
    const geometry = this.meshes[0].geometry;
    if (geometry !== EMPTY_GEOMETRY) geometry.dispose();
    this.count = 0;
    for (const mesh of this.meshes) {
      mesh.geometry = EMPTY_GEOMETRY;
      mesh.visible = false;
    }
  }

  /** Removes the layer from the scene for good. */
  dispose() {
    this.clear();
    for (const mesh of this.meshes) mesh.removeFromParent();
  }
}

/** Per-instance data is 8 floats: aI (x, y, z, scale) then aJ (turn, tilt, fall direction, tint). */
const FLOATS_PER_INSTANCE = 8;

/** A model drawn many times in one call, each copy placed by 8 floats of instance data that set() replaces. */
class InstancedModel {
  constructor(model, material) {
    this.geometry = geometryFrom(model, new THREE.InstancedBufferGeometry());
    this.geometry.instanceCount = 0;
    this.capacity = 0;
    this.data = null;
    this.buffer = null;
    this.mesh = new THREE.Mesh(this.geometry, material);
    this.mesh.renderOrder = ORDER.models;
    // copies are placed in the shader, anywhere on the map, so the model's own bounds say nothing
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.matrixAutoUpdate = false;
    world.add(this.mesh);
  }

  /** Draws one copy per 8 numbers in `list` this frame. */
  set(list) {
    const count = list.length / FLOATS_PER_INSTANCE;
    this.mesh.visible = count > 0;
    this.geometry.instanceCount = count;
    if (!count) return;
    if (count > this.capacity) this.grow(count);
    this.data.set(list);
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, list.length);
    this.buffer.needsUpdate = true;
  }

  /** Makes room for at least `count` copies, doubling so it rarely happens. */
  grow(count) {
    this.capacity = Math.max(64, this.capacity * 2, count);
    this.data = new Float32Array(this.capacity * FLOATS_PER_INSTANCE);
    this.buffer = new THREE.InstancedInterleavedBuffer(this.data, FLOATS_PER_INSTANCE);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aI', new THREE.InterleavedBufferAttribute(this.buffer, 4, 0));
    this.geometry.setAttribute('aJ', new THREE.InterleavedBufferAttribute(this.buffer, 4, 4));
  }
}

/** A mesh whose whole contents are replaced now and then, such as all the bushes of one kind. */
class RebuiltMesh {
  constructor(material) {
    this.mesh = new THREE.Mesh(EMPTY_GEOMETRY, material);
    this.mesh.renderOrder = ORDER.models;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.matrixAutoUpdate = false;
    world.add(this.mesh);
  }

  /** Shows `model` (models.js Geo) instead of what was there. */
  set(model) {
    if (this.mesh.geometry !== EMPTY_GEOMETRY) this.mesh.geometry.dispose();
    const empty = !model.p.length;
    this.mesh.geometry = empty ? EMPTY_GEOMETRY : geometryFrom(model);
    this.mesh.visible = !empty;
  }
}

const LEAF_TEXTURE_SIZE = 16;

/** Makes a small RGBA texture that repeats and stays crisp (nearest-pixel), from `pixels`. */
function pixelTexture(pixels) {
  const texture = new THREE.DataTexture(pixels, LEAF_TEXTURE_SIZE, LEAF_TEXTURE_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

const BUSH_GREENS = [[40, 92, 38], [56, 118, 46], [78, 144, 58], [66, 132, 52]];

/**
 * The berry bush texture: leaves with holes (transparent pixels) that get more common toward the edges, so the
 * bush's outline is ragged; with `ripe`, red berries dotted over it.
 */
function leafTex(ripe) {
  const size = LEAF_TEXTURE_SIZE;
  const pixels = new Uint8Array(size * size * 4);
  const random = mulberry(ripe ? 11 : 12);
  for (let i = 0; i < size * size; i++) {
    const green = BUSH_GREENS[(random() * 4) | 0];
    const fromCentre = Math.max(Math.abs(((i % size) + 0.5) / size - 0.5), Math.abs((((i / size) | 0) + 0.5) / size - 0.5));
    const holeChance = 0.2 + 0.75 * smooth(0.3, 0.47, fromCentre);
    pixels.set([green[0], green[1], green[2], random() < holeChance ? 0 : 255], i * 4);
  }
  if (ripe) {
    for (let berry = 0; berry < 9; berry++) {
      const x = 3 + ((random() * 10) | 0);
      const y = 3 + ((random() * 10) | 0);
      const at = (x + size * y) * 4;
      pixels.set([196, 28, 52, 255], at);
      if (random() < 0.6) pixels.set([228, 96, 112, 255], at + 4); // a highlight beside it
      if (random() < 0.5) pixels.set([140, 20, 60, 255], at + size * 4); // a shadow below it
    }
  }
  return pixelTexture(pixels);
}

/**
 * The tree canopy texture: near-white speckles (the model's own colour tints them) with about 38% holes, which
 * cut the leaf shells into ragged foliage.
 */
function canopyTex() {
  const size = LEAF_TEXTURE_SIZE;
  const pixels = new Uint8Array(size * size * 4);
  const random = mulberry(21);
  const shades = [[255, 255, 248], [226, 240, 214], [200, 214, 186], [244, 250, 224]];
  for (let i = 0; i < size * size; i++) {
    const shade = shades[(random() * 4) | 0];
    pixels.set([shade[0], shade[1], shade[2], random() < 0.38 ? 0 : 255], i * 4);
  }
  return pixelTexture(pixels);
}

// The materials. Terrain chunks: opaque blocks with surface detail, see-through water, and the ghost above the cut
// in two passes (see render/chunks.js).
const terrainMaterial = worldMaterial({ uniforms: { uTer: 1 } });
const waterMaterial = worldMaterial({ uniforms: { uWater: 1, uAlpha: 0.8 }, ...SEE_THROUGH, depthWrite: false });
// The ghost's first pass only lays down depth; it is "transparent" so that three.js draws it after the water.
const ghostDepthMaterial = worldMaterial({ transparent: true, blending: THREE.NoBlending, colorWrite: false });
const ghostMaterial = worldMaterial({ uniforms: { uGhost: 1, uAlpha: CFG.view.ghostOpacity }, ...SEE_THROUGH, depthWrite: false, depthFunc: THREE.EqualDepth });
// Models: trees get the leaf texture and the fade that keeps people visible; items and fittings are plain.
const treeMaterial = worldMaterial({ instanced: true, uniforms: { uTex: 1, uTexK: 1.7, uS: canopyTex() } });
const itemMaterial = worldMaterial({ instanced: true });
const figureMaterial = worldMaterial();
// Bushes are cut-out cubes seen from inside too, so both sides are drawn.
const bushMaterial = (ripe) => worldMaterial({ uniforms: { uTex: 1, uS: leafTex(ripe) }, side: THREE.DoubleSide });

// The instanced models, by index: 0 to 3 trees (pine, oak, birch) and log piles, 4 to 7 stone, coal, iron and gold
// heaps, 8 stone bricks on a stockpile, 9 a basket of berries, 10 a door, 11 a window frame, 12 a shutter.
const TREE_KINDS = 3;
const modelShapes = [0, 1, 2, 3].map((kind) => treeGeo(kind));
for (const type of ['stone', 'coal', 'iron', 'gold']) modelShapes.push(itemGeo(type));
modelShapes.push(brickGeo(), basketGeo(), doorGeo(), windowFrameGeo(), shutterGeo());
const models = modelShapes.map((shape, index) => new InstancedModel(shape, index < TREE_KINDS ? treeMaterial : itemMaterial));

// Berry bushes: ripe and picked ones use different textures, so they are two meshes.
const bushRipe = new RebuiltMesh(bushMaterial(true));
const bushBare = new RebuiltMesh(bushMaterial(false));

export { THREE, cv, renderer, scene, camera, world, ORDER, SEE_THROUGH, shared, noiseTexture, worldMaterial, geometryFrom, ChunkMesh, terrainMaterial, waterMaterial, ghostDepthMaterial, ghostMaterial, treeMaterial, figureMaterial, models, bushRipe, bushBare };
