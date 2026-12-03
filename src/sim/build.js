// Building: cells the player marked to be filled with a block, the safety rule for filling them, placing the block,
// and the goal tests people search for (a cell to build, material to build it with).
//
// W.build maps a marked cell (an air cell, x + N * (z + N * y)) to { type, claim }: the item type it is to be built
// from (stone makes stone bricks, logs make wooden planks; see BUILDS in items.js) and the id of the person who
// took the job, or null. A block needs support: a solid block below it, or beside it on one of its four sides, so
// walls rise from the ground and steps or ledges can be built out from a cliff or wall (blocks don't fall).
//
// Doors and windows are decorations: marked the same way (type 'door' or 'window'), but fitted without material.
// They are blocks too (DOOR, WINDOW), not solid and see-through; doors can be walked through, windows can't. A
// door stands on a floor; a window, like a block, needs support below or beside it. W.decor holds every cell with
// a door or window, and W.shut the windows whose shutters are closed.
import { BUILDS, placeAt } from './items.js';
import { isBad, localCells, reachable } from './jobs.js';
import { GIVE_UP, GRAB, REACH, search, swimmable, treeAt } from './path.js';
import { AIR, DOOR, H, OP, WINDOW } from '../world/blocks.js';
import { skyPlaced } from '../world/light.js';

/** The decorations, by mark type: the block each one fits. */
const DECORATIONS = { door: DOOR, window: WINDOW };

/** The block a mark of `type` becomes: an item's block for stone and logs, or a decoration's. */
const blockFor = (type) => BUILDS[type] ?? DECORATIONS[type];

/** At most this many safety checks per search for a cell to build, so one search can't stall a frame. */
const SAFETY_CHECKS_PER_SEARCH = 16;
/** The biggest pocket a block may close off (about a 20 by 20 room); anything bigger is treated as the world. */
const LARGEST_SEALED_POCKET = 400;

/** Marks cell `cell` to be built from item `type`. Returns whether anything changed. */
function markBuild(W, cell, type) {
  const mark = W.build.get(cell);
  if (mark && mark.type === type) return false;
  W.build.set(cell, { type, claim: mark ? mark.claim : null });
  return true;
}

/** Unmarks cell `cell`. Returns whether it was marked. Whoever was on their way notices and gives up. */
function unmarkBuild(W, cell) {
  return W.build.delete(cell);
}

/**
 * Whether block `blockId` could go into cell (x, y, z) now: it is air (not water), it has support (a door needs a
 * floor), and it holds no tree, berry bush or stockpile tile. Loose items there are moved out of the way.
 */
function buildable(W, x, y, z, blockId) {
  const N = W.N;
  if (x < 0 || z < 0 || x >= N || z >= N || y < 1 || y >= H) return false;
  const cell = x + N * (z + N * y);
  if (W.vox[cell] !== AIR || !supported(W, x, y, z, blockId === DOOR)) return false;
  const tree = treeAt(W, x, z);
  if (tree && y >= tree.y) return false; // the trunk or inside the canopy
  return !W.bushAt.has(cell) && !W.slots.has(cell);
}

/** The cells whose block can hold up a new block: below it, and beside it on each side. */
const SUPPORTS = [[0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1]];

/**
 * Whether a block in cell (x, y, z) would rest on, or be attached to, a solid block that isn't about to be dug.
 * With `floorOnly`, only the block below counts.
 */
function supported(W, x, y, z, floorOnly) {
  const N = W.N;
  for (const [dx, dy, dz] of floorOnly ? SUPPORTS.slice(0, 1) : SUPPORTS) {
    const supportX = x + dx;
    const supportZ = z + dz;
    if (supportX < 0 || supportZ < 0 || supportX >= N || supportZ >= N) continue;
    const support = supportX + N * (supportZ + N * (y + dy));
    if (OP[W.vox[support]] && !W.des[support]) return true;
  }
  return false;
}

/**
 * Fills cell (x, y, z) with block `blockId`: keeps the surface height and the sky light table exact (solid blocks
 * only; doors and windows let light through), clears the mark, and moves loose items in the cell: onto a new solid
 * block, or to `itemsTo` ([x, y, z], where the builder stands) for a window. Items can stay in a doorway. Returns
 * whether it was placed.
 */
function place(W, x, y, z, blockId, itemsTo = [x, y + 1, z]) {
  if (!buildable(W, x, y, z, blockId)) return false;
  const N = W.N;
  const cell = x + N * (z + N * y);
  W.vox[cell] = blockId;
  if (OP[blockId]) {
    skyPlaced(W, x, y, z);
    const column = x + N * z;
    if (y > W.hm[column]) W.hm[column] = y;
  } else {
    W.decor.add(cell);
  }
  W.build.delete(cell);
  if (W.bad) W.bad.delete(cell);

  const loose = W.itemAt.get(cell);
  if (loose && blockId !== DOOR) {
    W.itemAt.delete(cell);
    const [toX, toY, toZ] = OP[blockId] ? [x, y + 1, z] : itemsTo;
    for (const item of loose) {
      Object.assign(item, { x: toX, y: toY, z: toZ });
      placeAt(W, item);
    }
  }
  return true;
}

/**
 * Whether a builder at `start` can fill cell `position` ([x, y, z]) with block `blockId` without walling anyone or
 * anything in. `people` holds the cells people stand in or are stepping into.
 *
 * Filling a cell changes only moves between cells within one column and one level of it (moving into it, stepping
 * up beside it, a diagonal past its corner). So anything it cuts off from the builder includes one of those nearby
 * cells. Unlike digging, closing places off is the point of building (the top of a finished wall, a sealed room),
 * so a nearby cell may lose its way back as long as the pocket it is in now is small and holds nothing that
 * matters: no person, item, stockpile tile, berry bush, or work marked there. A bigger pocket counts as part of
 * the world being split, which is never allowed.
 */
function safeBuild(W, start, position, blockId, people = new Set()) {
  const N = W.N;
  const [x, y, z] = position;
  const cell = x + N * (z + N * y);
  const around = [x, y - 1, z]; // localCells looks from one below its block to two above
  const reachableBefore = reachable(W, start, localCells(W, around), 5000);
  reachableBefore.delete(cell);
  // try the block, look at what it cut off, and take it out again
  W.vox[cell] = blockId;
  const stillReachable = reachable(W, start, [...reachableBefore], 5000);
  const checked = new Set();
  let safe = true;
  for (const cutOff of reachableBefore) {
    if (stillReachable.has(cutOff) || checked.has(cutOff)) continue;
    if (!emptyPocket(W, cutOff, people, checked)) {
      safe = false;
      break;
    }
  }
  W.vox[cell] = AIR;
  return safe;
}

/**
 * Whether the cells reachable from `cell` are few (LARGEST_SEALED_POCKET at most) and hold nothing that matters.
 * Adds the cells it visits to `checked`.
 */
function emptyPocket(W, cell, people, checked) {
  const N = W.N;
  const layerSize = N * N;
  const start = [cell % N, Math.floor(cell / layerSize), Math.floor((cell % layerSize) / N)];
  let size = 0;
  let matters = false;
  // the search's limit counts every cell it takes off its queue, repeats included, so here it is only a backstop
  search(W, start, (x, y, z) => {
    const here = x + N * (z + N * y);
    checked.add(here);
    size++;
    matters = size > LARGEST_SEALED_POCKET || holdsSomething(W, here, people);
    return matters;
  }, null, LARGEST_SEALED_POCKET * 10);
  return !matters;
}

/** Whether cell `cell` holds something that must stay reachable: a person, items, a tile, a bush, or marked work. */
function holdsSomething(W, cell, people) {
  const floor = cell - W.N * W.N;
  return people.has(cell) || W.itemAt.has(cell) || W.slots.has(cell) || W.bushAt.has(cell) || W.build.has(cell) || W.des[floor] === 1;
}

/** Whether marked cell `cell` is free for person `me` to build: nobody else took it, and it isn't judged unsafe. */
function buildJobOpen(W, cell, mark, me) {
  return (mark.claim == null || mark.claim === me) && !isBad(W, cell);
}

/**
 * The item types with marked cells waiting for them, beyond what people already fetching material will cover,
 * as a Set. `fetching` counts, per type, the people already on their way to pick some up for building.
 */
function typesWanted(W, me, fetching) {
  const open = new Map();
  for (const [cell, mark] of W.build) {
    if (buildJobOpen(W, cell, mark, me)) open.set(mark.type, (open.get(mark.type) || 0) + 1);
  }
  const wanted = new Set();
  for (const [type, count] of open) if (count > (fetching.get(type) || 0)) wanted.add(type);
  return wanted;
}

/**
 * Goal test for "find a cell to build", for search(): a marked cell within reach of where person `me` would stand,
 * to be built from one of the item `types`, that nobody else took, nobody stands in (`occupied`), can be built
 * now, and strands no one. Returns GIVE_UP once no cell is left that could match.
 */
function buildGoal(W, me, types, occupied) {
  const N = W.N;
  const unsafe = W.bad || (W.bad = new Map());
  let safetyChecks = 0;
  let open = 0;
  for (const [cell, mark] of W.build) if (types.has(mark.type) && buildJobOpen(W, cell, mark, me)) open++;

  return (x, y, z) => {
    if (!open || safetyChecks >= SAFETY_CHECKS_PER_SEARCH) return GIVE_UP;
    if (swimmable(W, x, y, z)) return null;
    // nor builds standing on a block someone else is about to dig
    const floorClaim = W.claim.get(x + N * (z + N * (y - 1)));
    if (floorClaim !== undefined && floorClaim !== me) return null;
    for (const [dx, dy, dz] of REACH) {
      const cellX = x + dx;
      const cellY = y + dy;
      const cellZ = z + dz;
      if (cellX < 0 || cellZ < 0 || cellX >= N || cellZ >= N || cellY < 1 || cellY >= H) continue;
      const cell = cellX + N * (cellZ + N * cellY);
      const mark = W.build.get(cell);
      if (!mark || !types.has(mark.type) || !buildJobOpen(W, cell, mark, me)) continue;
      if (occupied.has(cell) || !buildable(W, cellX, cellY, cellZ, blockFor(mark.type))) continue;
      if (safetyChecks >= SAFETY_CHECKS_PER_SEARCH) return null;
      safetyChecks++;
      if (!safeBuild(W, [x, y, z], [cellX, cellY, cellZ], blockFor(mark.type), occupied)) {
        unsafe.set(cell, W.now || 0);
        open--;
        continue;
      }
      return { type: 'build', m: mark, i: cell, b: [cellX, cellY, cellZ] };
    }
    return null;
  };
}

/**
 * Goal test for "find material to build with": an item of one of the `types` within reach, lying loose or on a
 * stockpile tile (the top of the stack), that nobody else is fetching.
 */
function materialGoal(W, types) {
  const N = W.N;
  return (x, y, z) => {
    if (swimmable(W, x, y, z)) return null;
    for (const [dx, dy, dz] of GRAB) {
      const itemX = x + dx;
      const itemY = y + dy;
      const itemZ = z + dz;
      if (itemX < 0 || itemZ < 0 || itemX >= N || itemZ >= N || itemY < 0 || itemY >= H) continue;
      const cell = itemX + N * (itemZ + N * itemY);
      const slot = W.slots.get(cell);
      const top = slot && slot.items[slot.items.length - 1];
      if (top && !top.res && types.has(top.type)) return { type: 'pick', it: top, forBuild: true };
      const loose = W.itemAt.get(cell);
      if (!loose) continue;
      for (const item of loose) if (!item.res && types.has(item.type)) return { type: 'pick', it: item, forBuild: true };
    }
    return null;
  };
}

export { DECORATIONS, blockFor, markBuild, unmarkBuild, buildable, place, safeBuild, buildJobOpen, typesWanted, buildGoal, materialGoal };
