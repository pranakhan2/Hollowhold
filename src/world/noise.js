// Seeded Perlin noise and fractal sums for terrain generation, and a tileable noise cube for the shaders.

/**
 * Makes a 3D Perlin noise function from a seeded random generator `random` (see mulberry in util/math.js).
 * The returned function maps (x, y, z) to a smooth value of roughly -1 to 1, the same for the same seed.
 */
function perlin(random) {
  // a shuffled permutation of 0..255, repeated twice so lookups never need to wrap
  const shuffled = [];
  for (let i = 0; i < 256; i++) shuffled[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = (random() * (i + 1)) | 0;
    const swap = shuffled[i];
    shuffled[i] = shuffled[j];
    shuffled[j] = swap;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = shuffled[i & 255];

  // Perlin's improved fade curve, 6t^5 - 15t^4 + 10t^3
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + t * (b - a);

  // dot product of the offset (x, y, z) with one of 12 gradient directions picked by the hash
  function gradient(hash, x, y, z) {
    const u = hash < 8 ? x : y;
    const v = hash < 4 ? y : hash === 12 || hash === 14 ? x : z;
    return ((hash & 1) ? -u : u) + ((hash & 2) ? -v : v);
  }

  return (x, y, z) => {
    // the lattice cell the point is in, and the point's position inside it
    let cellX = Math.floor(x);
    let cellY = Math.floor(y);
    let cellZ = Math.floor(z);
    x -= cellX;
    y -= cellY;
    z -= cellZ;
    cellX &= 255;
    cellY &= 255;
    cellZ &= 255;

    const u = fade(x);
    const v = fade(y);
    const w = fade(z);

    // hashes of the cell's eight corners
    const a = perm[cellX] + cellY;
    const aa = perm[a] + cellZ;
    const ab = perm[a + 1] + cellZ;
    const b = perm[cellX + 1] + cellY;
    const ba = perm[b] + cellZ;
    const bb = perm[b + 1] + cellZ;

    // blend the eight corner gradients
    const nearZ = lerp(
      lerp(gradient(perm[aa] & 15, x, y, z), gradient(perm[ba] & 15, x - 1, y, z), u),
      lerp(gradient(perm[ab] & 15, x, y - 1, z), gradient(perm[bb] & 15, x - 1, y - 1, z), u),
      v,
    );
    const farZ = lerp(
      lerp(gradient(perm[aa + 1] & 15, x, y, z - 1), gradient(perm[ba + 1] & 15, x - 1, y, z - 1), u),
      lerp(gradient(perm[ab + 1] & 15, x, y - 1, z - 1), gradient(perm[bb + 1] & 15, x - 1, y - 1, z - 1), u),
      v,
    );
    return lerp(nearZ, farZ, w);
  };
}

/**
 * Fractal noise: `octaves` layers of `noise`, each at twice the horizontal frequency and half the strength of the
 * one before, averaged. y is passed through unscaled, so callers use it to pick an independent slice of noise.
 */
function fbm(noise, x, y, z, octaves) {
  let sum = 0;
  let amplitude = 1;
  let frequency = 1;
  let totalAmplitude = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * noise(x * frequency, y, z * frequency);
    totalAmplitude += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / totalAmplitude;
}

/**
 * A tileable cube of smooth noise, `size` texels a side, as bytes centred on 128, for the shaders: terrain
 * detail and clouds sample it in world or sky space, so it wraps without seams, and the GPU's filtering and
 * mipmaps do the smoothing.
 */
function noiseVolume(size, random) {
  const count = size * size * size;
  const values = new Float32Array(count);
  const blurred = new Float32Array(count);
  // index of texel (x, y, z), wrapping around every edge so the cube tiles
  const texel = (x, y, z) => ((x + size) % size) + size * (((y + size) % size) + size * ((z + size) % size));

  for (let i = 0; i < count; i++) values[i] = random();

  // three wrapped box blurs along each axis make features a few texels wide
  for (let pass = 0; pass < 3; pass++) {
    for (const [dx, dy, dz] of [[1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
      for (let z = 0; z < size; z++) {
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            blurred[texel(x, y, z)] = (values[texel(x - dx, y - dy, z - dz)] + values[texel(x, y, z)] + values[texel(x + dx, y + dy, z + dz)]) / 3;
          }
        }
      }
      values.set(blurred);
    }
  }

  // rescale to a fixed spread around 128, whatever the blur did to the contrast
  let mean = 0;
  for (let i = 0; i < count; i++) mean += values[i];
  mean /= count;
  let variance = 0;
  for (let i = 0; i < count; i++) variance += (values[i] - mean) ** 2;
  const deviation = Math.sqrt(variance / count);

  const bytes = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    bytes[i] = Math.max(0, Math.min(255, Math.round(128 + ((values[i] - mean) / deviation) * 42)));
  }
  return bytes;
}

export { perlin, fbm, noiseVolume };
