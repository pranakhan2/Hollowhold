// WebGL setup: the shader program, vertex buffers, models and textures.
//
// Vertex attributes, shared by everything drawn with the main program:
//   0 position (3 floats), 1 colour (4 bytes, alpha is AO), 2 normal (4 bytes, the 4th is a flag or material),
//   3 and 4 per-instance data for instanced models: (x, y, z, scale) and (turn, tilt, fall direction, tint).
import { basketGeo, brickGeo, doorGeo, itemGeo, shutterGeo, treeGeo, windowFrameGeo } from '../models.js';
import { $ } from '../ui/dom.js';
import { mulberry, smooth } from '../util/math.js';
import { noiseVolume } from '../world/noise.js';
import { FS, VS } from './shaders.js';

const cv = $('c');
const gl = cv.getContext('webgl2', { antialias: true });

function compileShader(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw gl.getShaderInfoLog(shader);
  return shader;
}

const pg = gl.createProgram();
gl.attachShader(pg, compileShader(gl.VERTEX_SHADER, VS));
gl.attachShader(pg, compileShader(gl.FRAGMENT_SHADER, FS));
gl.linkProgram(pg);

const UNIFORM_NAMES = ['uM', 'uModel', 'uT', 'uWater', 'uEye', 'uSun', 'uFog', 'uFlatC', 'uAlpha', 'uFlat', 'uFogN', 'uFogF', 'uFade', 'uChar', 'uNC', 'uTex', 'uS', 'uTexK', 'uGhost', 'uCut', 'uNz', 'uTer'];
/** U[name] = the location of uniform `name` in the main program. */
const U = {};
for (const name of UNIFORM_NAMES) U[name] = gl.getUniformLocation(pg, name);

// Things that aren't instanced read the instance attributes as constants: no offset, no turn, scale 1.
gl.vertexAttrib4f(3, 0, 0, 0, 1);
gl.vertexAttrib4f(4, 0, 0, 0, 1);

// Texture unit 1 holds a tileable 3D noise cube for the whole session: terrain surface detail and the sky's clouds.
const NOISE_SIZE = 32;
const texNoise = gl.createTexture();
gl.activeTexture(gl.TEXTURE1);
gl.bindTexture(gl.TEXTURE_3D, texNoise);
gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, NOISE_SIZE, NOISE_SIZE, NOISE_SIZE, 0, gl.RED, gl.UNSIGNED_BYTE, noiseVolume(NOISE_SIZE, mulberry(7)));
setTextureParameters(gl.TEXTURE_3D, gl.LINEAR_MIPMAP_LINEAR, gl.LINEAR, [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]);
gl.generateMipmap(gl.TEXTURE_3D);
gl.activeTexture(gl.TEXTURE0);
gl.useProgram(pg);
gl.uniform1i(U.uNz, 1);

/** Sets the bound texture's filters, and makes it repeat along each of the `wrapAxes`. */
function setTextureParameters(target, minFilter, magFilter, wrapAxes) {
  gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, minFilter);
  gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, magFilter);
  for (const axis of wrapAxes) gl.texParameteri(target, axis, gl.REPEAT);
}

const ID4 = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Makes a vertex buffer for attribute `location` in the bound vertex array, optionally filled with `data`. */
function vbuf(location, data, size, type, normalized, stride) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  if (data) gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(location);
  gl.vertexAttribPointer(location, size, type, normalized, stride, 0);
  return buffer;
}

/** The three standard attributes (position, colour, normal) on empty buffers, in the bound vertex array. */
function standardAttributes() {
  return [vbuf(0, null, 3, gl.FLOAT, false, 0), vbuf(1, null, 4, gl.UNSIGNED_BYTE, true, 0), vbuf(2, null, 4, gl.BYTE, true, 4)];
}

/** An empty indexed mesh, for terrain chunks; fill it with upload(). */
function mkMesh() {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const b = standardAttributes();
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bindVertexArray(null);
  return { vao, b, ib, count: 0 };
}

/** Uploads a mesher buffer (world/mesh.js Buf) into mesh M. */
function upload(M, B) {
  gl.bindVertexArray(M.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, M.b[0]);
  gl.bufferData(gl.ARRAY_BUFFER, B.p.subarray(0, B.nv * 3), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, M.b[1]);
  gl.bufferData(gl.ARRAY_BUFFER, B.c.subarray(0, B.nv * 4), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, M.b[2]);
  gl.bufferData(gl.ARRAY_BUFFER, B.n.subarray(0, B.nv * 4), gl.STATIC_DRAW);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, B.i.subarray(0, B.ni), gl.STATIC_DRAW);
  M.count = B.ni;
  gl.bindVertexArray(null);
}

/**
 * Uploads a model (models.js Geo). With `instanced`, it also gets an instance buffer (ib) feeding attributes 3 and
 * 4, two vec4s per instance, so one draw call can put many copies around the world.
 */
function mkModel(model, instanced) {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  vbuf(0, new Float32Array(model.p), 3, gl.FLOAT, false, 0);
  vbuf(1, new Uint8Array(model.c), 4, gl.UNSIGNED_BYTE, true, 0);
  vbuf(2, new Int8Array(model.n), 4, gl.BYTE, true, 4);
  let ib = null;
  if (instanced) {
    ib = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ib);
    const INSTANCE_STRIDE = 32;
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, INSTANCE_STRIDE, 0);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, INSTANCE_STRIDE, 16);
    gl.vertexAttribDivisor(4, 1);
  }
  gl.bindVertexArray(null);
  return { vao, count: model.p.length / 3, ib, n: 0 };
}

// The instanced models, by index: 0 to 3 trees (pine, oak, birch) and log piles, 4 to 7 stone, coal, iron and gold
// heaps, 8 stone bricks on a stockpile, 9 a basket of berries, 10 a door, 11 a window frame, 12 a shutter.
const models = [0, 1, 2, 3].map((kind) => mkModel(treeGeo(kind), true));
for (const type of ['stone', 'coal', 'iron', 'gold']) models.push(mkModel(itemGeo(type), true));
models.push(mkModel(brickGeo(), true));
models.push(mkModel(basketGeo(), true));
for (const model of [doorGeo(), windowFrameGeo(), shutterGeo()]) models.push(mkModel(model, true));

const LEAF_TEXTURE_SIZE = 16;

/** Makes a small RGBA texture that repeats and stays crisp (nearest-pixel), from `pixels`. */
function pixelTexture(pixels) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, LEAF_TEXTURE_SIZE, LEAF_TEXTURE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  setTextureParameters(gl.TEXTURE_2D, gl.NEAREST, gl.NEAREST, [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]);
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
const texRipe = leafTex(true);
const texBare = leafTex(false);

/**
 * The tree canopy texture: near-white speckles (the model's own colour tints them) with about 38% holes, which
 * cut the leaf shells into ragged foliage.
 */
const texCanopy = (() => {
  const size = LEAF_TEXTURE_SIZE;
  const pixels = new Uint8Array(size * size * 4);
  const random = mulberry(21);
  const shades = [[255, 255, 248], [226, 240, 214], [200, 214, 186], [244, 250, 224]];
  for (let i = 0; i < size * size; i++) {
    const shade = shades[(random() * 4) | 0];
    pixels.set([shade[0], shade[1], shade[2], random() < 0.38 ? 0 : 255], i * 4);
  }
  return pixelTexture(pixels);
})();

/** A non-indexed model whose contents change, such as all the bushes in one mesh; fill it with fillModel(). */
function dynModel() {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const b = standardAttributes();
  gl.bindVertexArray(null);
  return { vao, b, count: 0 };
}

function fillModel(target, model) {
  gl.bindBuffer(gl.ARRAY_BUFFER, target.b[0]);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(model.p), gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, target.b[1]);
  gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(model.c), gl.DYNAMIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, target.b[2]);
  gl.bufferData(gl.ARRAY_BUFFER, new Int8Array(model.n), gl.DYNAMIC_DRAW);
  target.count = model.p.length / 3;
}

// Berry bushes: ripe and picked ones use different textures, so they are two meshes.
const bushRipe = dynModel();
const bushBare = dynModel();

/** A position-only vertex array, for flat-coloured lines and overlays; n is the vertex count. */
function flatVao() {
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const b = vbuf(0, null, 3, gl.FLOAT, false, 0);
  gl.bindVertexArray(null);
  return { vao, b, n: 0 };
}
const lineV = flatVao(); // selection box
const prevV = flatVao(); // outline of the region being dragged
const prevF = flatVao(); // fill of the region being dragged
const desV = flatVao(); // blocks marked for digging
const buildV = flatVao(); // cells marked for building
const slotV = flatVao(); // stockpile tiles

// A flat disc of 14 segments as a triangle fan: the shadow under each person, and the ring under the followed one.
const dVao = gl.createVertexArray();
gl.bindVertexArray(dVao);
{
  const DISC_SEGMENTS = 14;
  const DISC_RADIUS = 0.42;
  const vertices = [0, 0.03, 0];
  for (let i = 0; i <= DISC_SEGMENTS; i++) {
    const angle = (i / DISC_SEGMENTS) * 6.2832;
    vertices.push(Math.cos(angle) * DISC_RADIUS, 0.03, Math.sin(angle) * DISC_RADIUS);
  }
  vbuf(0, new Float32Array(vertices), 3, gl.FLOAT, false, 0);
}
gl.bindVertexArray(null);

/** Frees a mesh made by mkMesh. */
function freeMesh(mesh) {
  gl.deleteVertexArray(mesh.vao);
  for (const buffer of mesh.b) gl.deleteBuffer(buffer);
  gl.deleteBuffer(mesh.ib);
}

export { cv, gl, pg, U, ID4, vbuf, mkMesh, upload, mkModel, models, leafTex, texRipe, texBare, texCanopy, dynModel, fillModel, bushRipe, bushBare, flatVao, lineV, prevV, prevF, desV, buildV, slotV, dVao, freeMesh };
