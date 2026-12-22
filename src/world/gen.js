// World generation: terrain, water, caves, ore, trees and berry bushes, all deterministic per seed.
//
// generate(seedText, size, settings) builds a world: the voxel grid (vox), the surface height of each column (hm),
// trees and bushes. Settings (from the World sheet, 0 to 1 unless noted): mtn (mountains), sea (water level, in
// blocks), forest, rivers. Every random choice comes from the seed, so the same seed and settings always give the
// same world.
import { CFG } from '../config.js';
import { clamp, hash3, hashStr, mulberry, rnd3, smooth } from '../util/math.js';
import { AIR, BASE, BEDROCK, CLAY, COAL, DIRT, GOLD, GRASS, GRAVEL, H, IRON, SAND, SNOW, STONE, WATER } from './blocks.js';
import { fbm, perlin } from './noise.js';

// Trees are drawn shorter and narrower than their raw model, so people stay visible in dense forest
// (config/nature.json).
const TREE_KY = CFG.nature.trees.heightScale;
const TREE_KX = CFG.nature.trees.canopyScale;
/** Tree kinds (pine, oak, birch): name, height h and canopy radius r, as drawn. */
const TK = CFG.nature.trees.kinds.map((kind) => ({ name: kind.name, h: kind.height * TREE_KY, r: kind.radius * TREE_KX }));

// Terrain shape (config/world.json "terrain"): hills, plateaus and river valleys.
const { hills: HILLS, plains: PLAINS, plateaus: PLATEAUS, rivers: RIVERS } = CFG.world.terrain;

// The 4-neighbourhood, used for slopes.
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]];

function generate(seedText, N, settings) {
  const seed = hashStr(seedText);
  const random = mulberry(seed);
  // One noise field per feature. They are created in a fixed order from the seeded generator; changing the order
  // would change every world.
  const noise = {
    continents: perlin(random),
    hills: perlin(random),
    mountains: perlin(random),
    rivers: perlin(random),
    warp: perlin(random),
    moisture: perlin(random),
    caveA: perlin(random),
    caveB: perlin(random),
    ore: perlin(random),
    surface: perlin(random),
  };

  const heights = new Int16Array(N * N);
  const moisture = new Float32Array(N * N);
  shapeTerrain(N, settings, noise, heights, moisture);

  const vox = new Uint8Array(N * N * H);
  const slopes = new Uint8Array(N * N);
  const surfaceBlocks = new Uint8Array(N * N);
  const highest = fillColumns(N, settings.sea, seed, noise, heights, vox, slopes, surfaceBlocks);

  const { trees, treeGrid } = plantTrees(N, settings, seed, heights, moisture, slopes, surfaceBlocks);
  const bushes = plantBushes(N, settings, seed, heights, moisture, slopes, surfaceBlocks, treeGrid);

  return { vox, hm: heights, N, sea: settings.sea, trees, tgrid: treeGrid, bushes, logs: [], maxY: Math.min(highest + 1, H - 1), seed };
}

/**
 * Pulls a height toward the nearest plateau level: wide flat treads, with the rise between two levels squeezed into
 * a share of the way (`rise`). strength 0 leaves the height alone, 1 terraces it fully.
 */
function terraced(height, strength) {
  if (strength <= 0) return height;
  const level = height / PLATEAUS.step;
  const base = Math.floor(level);
  const start = 0.5 - PLATEAUS.rise / 2;
  const flattened = (base + smooth(start, start + PLATEAUS.rise, level - base)) * PLATEAUS.step;
  return height + (flattened - height) * strength * PLATEAUS.strength;
}

/** Computes each column's surface height and moisture (which decides forests). */
function shapeTerrain(N, settings, noise, heights, moisture) {
  const sea = settings.sea;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      // domain warp: sample the large features at a wobbled position, so coastlines and ranges aren't blobby
      const warpedX = x + fbm(noise.warp, x * 0.012, 7.5, z * 0.012, 2) * 22;
      const warpedZ = z + fbm(noise.warp, x * 0.012, 9.5, z * 0.012, 2) * 22;

      const continent = clamp(fbm(noise.continents, warpedX * 0.006, 0.5, warpedZ * 0.006, 4) * 2.4, -1, 1);
      // broad, gentle hills: few octaves and a long wavelength, so the land rolls instead of crinkling
      const hills = fbm(noise.hills, x * HILLS.frequency, 1.5, z * HILLS.frequency, HILLS.octaves) * HILLS.height;
      // plains: small rises and dips around the base level are pressed flat, so the middle heights spread into
      // open country and the land only climbs or falls away properly further out
      const relief = continent * 12 + hills;
      let height = BASE + 2 + relief * smooth(0, PLAINS.reach, Math.abs(relief));

      // ridged mountains where the mountain mask is up
      const mountainMask = smooth(-0.04, 0.22, fbm(noise.mountains, warpedX * 0.01, 2.5, warpedZ * 0.01, 3)) * settings.mtn;
      if (mountainMask > 0) {
        let ridges = 0;
        let amplitude = 1;
        let frequency = 0.022;
        let totalAmplitude = 0;
        for (let octave = 0; octave < 4; octave++) {
          let ridge = 1 - Math.abs(noise.mountains(warpedX * frequency, 13.5 + octave * 3.1, warpedZ * frequency)) * 1.5;
          if (ridge < 0) ridge = 0;
          ridges += ridge * ridge * amplitude;
          totalAmplitude += amplitude;
          amplitude *= 0.5;
          frequency *= 2.1;
        }
        height += mountainMask * (10 + (ridges / totalAmplitude) * 52);
      }

      // plateaus: gather the lowlands into wide flat levels with short rises between them; mountains keep their shape
      height = terraced(height, 1 - Math.min(1, mountainMask * 2.5));

      // rivers: where the river noise crosses zero. A wide valley first eases the land down to a flood plain just
      // above the water, then a narrow channel is cut to just below the water level, so a river runs between low
      // banks rather than at the bottom of a canyon (both less so through mountains).
      if (settings.rivers > 0) {
        const riverDistance = Math.abs(fbm(noise.rivers, warpedX * 0.0075, 4.5, warpedZ * 0.0075, 3));
        const width = 0.016 * settings.rivers;
        const throughMountains = 1 - 0.8 * Math.min(1, mountainMask * 1.4);
        const valleyWidth = width * RIVERS.valleyWidth;
        const plain = sea + RIVERS.plainHeight;
        if (riverDistance < valleyWidth && height > plain) {
          const valley = smooth(0, 1, 1 - riverDistance / valleyWidth);
          height += (plain - height) * Math.min(1, valley * RIVERS.valleyStrength) * throughMountains;
        }
        const channelWidth = width * RIVERS.channelWidth;
        if (riverDistance < channelWidth) {
          const bank = smooth(0, 1, 1 - riverDistance / channelWidth);
          const bedHeight = sea - 1 - RIVERS.depth * Math.max(0, 1 - riverDistance / width);
          if (height > bedHeight) height += (bedHeight - height) * bank * throughMountains;
        }
      }

      heights[x + N * z] = Math.round(clamp(height, 4, H - 14));
      moisture[x + N * z] = fbm(noise.moisture, x * 0.02, 11.5, z * 0.02, 3);
    }
  }
}

/**
 * Fills every column with blocks: a surface block chosen by height and slope, soil under it, stone with caves and
 * ore below, a little bedrock at the bottom, and water up to the water level. Records each column's slope and
 * surface block. Returns the highest surface.
 */
function fillColumns(N, sea, seed, noise, heights, vox, slopes, surfaceBlocks) {
  const voxel = (x, y, z) => x + N * (z + N * y);
  let highest = sea;
  for (let z = 0; z < N; z++) {
    for (let x = 0; x < N; x++) {
      const column = x + N * z;
      const height = heights[column];

      // slope: the biggest height step to a neighbour
      let slope = 0;
      for (const [dx, dz] of SIDES) {
        const nx = clamp(x + dx, 0, N - 1);
        const nz = clamp(z + dz, 0, N - 1);
        slope = Math.max(slope, Math.abs(height - heights[nx + N * nz]));
      }
      slopes[column] = slope;

      const surface = surfaceBlock(x, z, height, slope, sea, noise.surface);
      surfaceBlocks[column] = surface;

      for (let y = 0; y <= height; y++) {
        vox[voxel(x, y, z)] = blockAt(x, y, z, height - y, height, surface, seed, noise);
      }
      for (let y = height + 1; y <= sea; y++) vox[voxel(x, y, z)] = WATER;
      if (height > highest) highest = height;
    }
  }
  return highest;
}

/** The top block of a column: lake beds, beaches, snowy peaks, bare rock on steep slopes and high up, grass elsewhere. */
function surfaceBlock(x, z, height, slope, sea, surfaceNoise) {
  const snowLine = BASE + 34 + fbm(surfaceNoise, x * 0.05, 1.5, z * 0.05, 2) * 10;
  const treeLine = BASE + 24 + fbm(surfaceNoise, x * 0.04, 3.5, z * 0.04, 2) * 8;
  if (height < sea) {
    if (sea - height <= 2) return SAND;
    return surfaceNoise(x * 0.08, 5.5, z * 0.08) > 0 ? CLAY : GRAVEL;
  }
  if (height <= sea + 1) return slope >= 3 ? STONE : SAND;
  if (height >= snowLine) return slope >= 5 ? STONE : SNOW;
  if (slope >= 3) return STONE;
  if (height > treeLine) return surfaceNoise(x * 0.12, 7.5, z * 0.12) > 0.12 ? GRAVEL : STONE;
  return GRASS;
}

/** The block at height y in a column, `depth` blocks below its surface. */
function blockAt(x, y, z, depth, height, surface, seed, noise) {
  if (y === 0 || (y < 3 && hash3(x, y, z, seed) % 3 === 0)) return BEDROCK;
  if (depth === 0) return surface;
  if (depth < 4) {
    // soil: dirt under grass, sand over stone under sand, a thin layer of clay or gravel on lake beds
    if (surface === GRASS) return DIRT;
    if (surface === SAND) return depth < 3 ? SAND : STONE;
    if (surface === CLAY || surface === GRAVEL) return depth < 2 ? surface : STONE;
    return STONE;
  }
  let block = STONE;
  // caves: where two noise fields are both near zero, which makes winding tunnels
  if (y > 3 && y < height - 5) {
    const a = noise.caveA(x * 0.055, y * 0.075, z * 0.055);
    const b = noise.caveB(x * 0.055, y * 0.075, z * 0.055);
    if (a * a + b * b < 0.0028) block = AIR;
  }
  // ore blobs: coal anywhere, iron below the terrain base, gold deeper still
  if (block === STONE) {
    if (noise.ore(x * 0.17, y * 0.17, z * 0.17) > 0.56) block = COAL;
    else if (y < BASE - 2 && noise.ore(x * 0.21 + 40, y * 0.21, z * 0.21) > 0.6) block = IRON;
    else if (y < BASE - 14 && noise.ore(x * 0.25 + 90, y * 0.25, z * 0.25) > 0.67) block = GOLD;
  }
  return block;
}

/** Places trees on gentle grass, denser where it is moist, at least three blocks apart. */
function plantTrees(N, settings, seed, heights, moisture, slopes, surfaceBlocks) {
  const trees = [];
  // treeGrid[column] = 1 + index into trees, or 0 for no tree
  const treeGrid = new Int32Array(N * N);
  for (let z = 2; z < N - 2; z++) {
    for (let x = 2; x < N - 2; x++) {
      const column = x + N * z;
      const height = heights[column];
      if (surfaceBlocks[column] !== GRASS || slopes[column] > 2) continue;
      const chance = smooth(-0.12, 0.22, moisture[column]) * settings.forest * 0.42 + 0.012 * settings.forest;
      if (rnd3(x, 7, z, seed) >= chance) continue;
      if (anyNearby(treeGrid, N, x, z, 2)) continue;

      // pines high up and in some moist spots, otherwise mostly oaks with some birches
      const kindRoll = rnd3(x, 11, z, seed);
      const kind = height > BASE + 15 || (moisture[column] > 0.2 && kindRoll < 0.35) ? 0 : kindRoll > 0.78 ? 2 : 1;
      trees.push({
        x,
        z,
        y: height + 1,
        kind,
        s: 0.8 + rnd3(x, 13, z, seed) * 0.38, // size
        rot: rnd3(x, 19, z, seed) * 6.2832,
        tint: 0.9 + rnd3(x, 17, z, seed) * 0.2,
        tilt: 0, // how far it leans (falling)
        fd: 0, // direction it falls
        mark: false, // marked for felling
        state: 0, // 0 standing, 1 falling, 2 fallen
        ft: 0, // seconds since it started falling
        gone: false,
      });
      treeGrid[column] = trees.length;
    }
  }
  return { trees, treeGrid };
}

/** Places berry bushes on gentle grass without trees, rarer than trees, never side by side. */
function plantBushes(N, settings, seed, heights, moisture, slopes, surfaceBlocks, treeGrid) {
  const bushes = [];
  const bushGrid = new Uint8Array(N * N);
  for (let z = 1; z < N - 1; z++) {
    for (let x = 1; x < N - 1; x++) {
      const column = x + N * z;
      if (surfaceBlocks[column] !== GRASS || treeGrid[column] || slopes[column] > 2) continue;
      const chance = smooth(-0.05, 0.3, moisture[column]) * settings.forest * 0.07;
      if (rnd3(x, 23, z, seed) >= chance) continue;
      if (anyNearby(bushGrid, N, x, z, 1)) continue;
      bushGrid[column] = 1;
      bushes.push({
        x,
        y: heights[column] + 1,
        z,
        ripe: rnd3(x, 29, z, seed) < 0.85,
        regrow: 0, // world time when it ripens again
        mark: false, // marked for foraging
        claim: null,
        gone: false,
        tint: 0.85 + rnd3(x, 31, z, seed) * 0.3,
      });
    }
  }
  return bushes;
}

/** Whether any column within `radius` of (x, z) is set in `grid`. */
function anyNearby(grid, N, x, z, radius) {
  for (let dz = -radius; dz <= radius; dz++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (grid[x + dx + N * (z + dz)]) return true;
    }
  }
  return false;
}

// Tree shade on the ground: a soft patch cast away from the sun (config view.sky.sunDirection), from a canopy about
// 2.3 blocks up. It is baked, so a moving sun (day and night) would need this redone, or real shadow maps.
const SUN = CFG.view.sky.sunDirection;
const CANOPY_HEIGHT = 2.3;
const SHADE_OFFSET_X = (SUN[0] / SUN[1]) * CANOPY_HEIGHT;
const SHADE_OFFSET_Z = (SUN[2] / SUN[1]) * CANOPY_HEIGHT;
const DARKEST_SHADE = 0.58;

/** Sets W.shade: how much light reaches each column's surface under the trees (1 is full sun). */
function computeShade(W) {
  const { N } = W;
  const shade = new Float32Array(N * N).fill(1);
  for (const tree of W.trees) {
    if (tree.gone) continue;
    const radius = TK[tree.kind].r * tree.s * 1.15;
    const centreX = tree.x + 0.5 - SHADE_OFFSET_X;
    const centreZ = tree.z + 0.5 - SHADE_OFFSET_Z;
    for (let z = Math.floor(centreZ - radius); z <= centreZ + radius; z++) {
      for (let x = Math.floor(centreX - radius); x <= centreX + radius; x++) {
        if (x < 0 || z < 0 || x >= N || z >= N) continue;
        const distance = Math.hypot(x + 0.5 - centreX, z + 0.5 - centreZ) / radius;
        if (distance < 1) shade[x + N * z] *= 1 - 0.3 * (1 - distance * distance);
      }
    }
  }
  for (let i = 0; i < shade.length; i++) if (shade[i] < DARKEST_SHADE) shade[i] = DARKEST_SHADE;
  W.shade = shade;
}

export { TREE_KY, TREE_KX, TK, generate, computeShade };
