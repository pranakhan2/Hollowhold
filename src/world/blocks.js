// Block ids, names, colours, and what digging each block takes and gives (config/blocks.json).
import { CFG } from '../config.js';

/** World height in blocks. */
const H = 96;
/** The height that generated terrain is built around. */
const BASE = 30;

// Block ids, as stored in the voxel grid (W.vox). The order matters: saves store these numbers.
const AIR = 0;
const STONE = 1;
const DIRT = 2;
const GRASS = 3;
const SAND = 4;
const GRAVEL = 5;
const SNOW = 6;
const WATER = 7;
const COAL = 8;
const IRON = 9;
const GOLD = 10;
const BEDROCK = 11;
const CLAY = 12;
// built by the crew (sim/jobs.js place): from stone items and from logs
const BRICK = 13;
const WOOD = 14;
// decorations the crew fits, drawn as models rather than cubes (render/frame.js): see-through, not solid
const DOOR = 15;
const WINDOW = 16;

/** Display names, indexed by block id. */
const NAMES = ['Air', 'Stone', 'Dirt', 'Grass', 'Sand', 'Gravel', 'Snow', 'Water', 'Coal seam', 'Iron ore', 'Gold vein', 'Bedrock', 'Clay', 'Stone bricks', 'Wooden planks', 'Wooden door', 'Window'];

/** Colour of each block's top face as [red, green, blue], 0 to 255, indexed by block id. */
const COL = [
  [0, 0, 0], // air
  [124, 126, 130], // stone
  [122, 86, 54], // dirt
  [96, 152, 62], // grass
  [219, 203, 140], // sand
  [141, 133, 128], // gravel
  [240, 244, 247], // snow
  [40, 98, 152], // water
  [54, 54, 60], // coal
  [184, 128, 96], // iron
  [226, 180, 58], // gold
  [50, 50, 56], // bedrock
  [150, 160, 172], // clay
  [158, 152, 142], // stone bricks
  [160, 116, 70], // wooden planks
  [132, 92, 54], // door
  [150, 110, 68], // window
];

/** Colour of each block's sides: the same as the top, except grass shows dirt and snow shows stone. */
const SIDE = COL.slice();
SIDE[GRASS] = COL[DIRT];
SIDE[SNOW] = COL[STONE];

/** OP[block] is 1 for opaque solid blocks (everything but air and water), 0 otherwise. */
const OP = new Uint8Array(16);
for (let block = 1; block <= WOOD; block++) OP[block] = block === WATER ? 0 : 1;

/** PASS[block] is 1 for what people can walk through: air, and doors. */
const PASS = new Uint8Array(32);
PASS[AIR] = 1;
PASS[DOOR] = 1;

/** Whether the crew can dig a block: everything except air, water and the indestructible bedrock. */
const minable = (block) => block !== AIR && block !== WATER && block !== BEDROCK;

/** Block ids by the names used in config/blocks.json. */
const BLOCK_ID = { air: AIR, stone: STONE, dirt: DIRT, grass: GRASS, sand: SAND, gravel: GRAVEL, snow: SNOW, water: WATER, coal: COAL, iron: IRON, gold: GOLD, bedrock: BEDROCK, clay: CLAY, brick: BRICK, wood: WOOD, door: DOOR, window: WINDOW };

/** DROP[block] = { item, chance }: the item digging the block leaves, and how often. */
const DROP = {};
/** DIG_T[block] = seconds it takes to dig the block. */
const DIG_T = {};

for (const [name, settings] of Object.entries(CFG.blocks)) {
  const id = BLOCK_ID[name];
  if (id === undefined) throw new Error(`config/blocks.json: unknown block "${name}"`);
  if (settings.digTime !== undefined) DIG_T[id] = settings.digTime;
  if (settings.drop) DROP[id] = { item: settings.drop, chance: settings.dropChance ?? 1 };
}

export { H, BASE, AIR, STONE, DIRT, GRASS, SAND, GRAVEL, SNOW, WATER, COAL, IRON, GOLD, BEDROCK, CLAY, BRICK, WOOD, DOOR, WINDOW, NAMES, COL, SIDE, OP, PASS, BLOCK_ID, minable, DROP, DIG_T };
