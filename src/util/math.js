// Small numeric helpers and seeded hashes used across the engine.

/** Limits value to the range [low, high]. */
const clamp = (value, low, high) => (value < low ? low : value > high ? high : value);

/** Smoothstep: 0 at or below `edgeLow`, 1 at or above `edgeHigh`, an S-curve in between. */
function smooth(edgeLow, edgeHigh, value) {
  const t = clamp((value - edgeLow) / (edgeHigh - edgeLow), 0, 1);
  return t * t * (3 - 2 * t);
}

/** A 3D vector scaled to length 1 (a zero vector stays zero). */
function nrm(vector) {
  const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

/** Cross product of two 3D vectors. */
function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

/** Dot product of two 3D vectors. */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** A 32-bit hash of a string, used to turn a world's seed text into a number. */
function hashStr(text) {
  let hash = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    hash = Math.imul(hash ^ text.charCodeAt(i), 3432918353);
    hash = (hash << 13) | (hash >>> 19);
  }
  return hash >>> 0;
}

/**
 * A seeded random number generator (Mulberry32). Returns a function that gives the next number in [0, 1) each
 * call, always the same sequence for the same seed, which keeps world generation and tests repeatable.
 */
function mulberry(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 32-bit hash of a grid position and a salt: the same inputs always give the same "random" number. */
function hash3(x, y, z, salt) {
  let hash = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(z, 0x9e3779b1) ^ salt;
  hash = Math.imul(hash ^ (hash >>> 15), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}

/** Like hash3, but as a number in [0, 1). */
const rnd3 = (x, y, z, salt) => hash3(x, y, z, salt) / 4294967296;

export { clamp, smooth, nrm, cross, dot, hashStr, mulberry, hash3, rnd3 };
