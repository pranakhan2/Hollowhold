// Job state, digging, the dig safety rules, and the goal tests people search for.
//
// Cells and blocks are identified by their index in the voxel grid, x + N * (z + N * y).
//
// Job state on the world (set up by initWorldState):
//   W.des      1 for every block marked to dig ("designated"), W.desSet the same as a set of indices
//   W.desTop   per column, the highest marked block, so work can go strictly top-down
//   W.claim    marked block -> id of the person heading to dig it
//   W.part     marked block -> which strip of a big dig it belongs to; W.owner strip -> person working it
//   W.bad      block -> time (ms) it was last judged unsafe to dig (see isBad)
//   W.force    blocks the player chose to "Dig anyway", skipping the safety check
//   W.build    cells marked to be built; W.decor cells with a door or window, W.shut closed windows (sim/build.js)
//   W.reach    every cell the crew can walk to, refreshed every few seconds while digs are marked (W.reachFlood
//              is the refresh in progress)
import { accepts, addItem, placeAt, slotType } from './items.js';
import { D8, GIVE_UP, GRAB, MAX_MOVES, REACH, cellPosition, listMoves, search, settle, standable, swimmable, treeAt, walkable } from './path.js';
import { rnd3 } from '../util/math.js';
import { AIR, DROP, H, OP, minable } from '../world/blocks.js';
import { skyDug } from '../world/light.js';

/** Adds empty job, item and stockpile state to a freshly generated or loaded world. */
function initWorldState(W) {
  const { N } = W;
  W.des = new Uint8Array(N * N * H);
  W.desSet = new Set();
  W.desTop = new Int16Array(N * N).fill(-1);
  W.claim = new Map();
  W.build = new Map();
  W.decor = new Set();
  W.shut = new Set();
  W.part = new Map();
  W.owner = new Map();
  W.gid = 0;
  W.items = [];
  W.itemAt = new Map();
  W.slots = new Map();
  W.time = 0;
  W.bushAt = new Map();
  for (const bush of W.bushes || []) W.bushAt.set(bush.x + N * (bush.z + N * bush.y), bush);
}

/** Marks (on true) or unmarks block `block` for digging. Returns whether anything changed. */
function setDes(W, block, on) {
  const N = W.N;
  const layerSize = N * N;
  const y = Math.floor(block / layerSize);
  const column = block - y * layerSize;
  if (on) {
    if (W.des[block]) return false;
    W.des[block] = 1;
    W.desSet.add(block);
    if (y > W.desTop[column]) W.desTop[column] = y;
    return true;
  }
  if (!W.des[block]) return false;
  W.des[block] = 0;
  W.desSet.delete(block);
  W.claim.delete(block);
  W.part.delete(block);
  if (y === W.desTop[column]) {
    // find the next marked block down this column
    let below = y - 1;
    while (below >= 0 && !W.des[column + layerSize * below]) below--;
    W.desTop[column] = below;
  }
  return true;
}

/**
 * Whether someone can stand somewhere to dig block (x, y, z), and get there (W.reach, when known). Marked blocks
 * nobody can stand next to (sheer pinnacles) must not hold up the work beneath them.
 */
function workable(W, x, y, z) {
  const N = W.N;
  const reach = W.reach;
  for (const [dx, dy, dz] of REACH) {
    const standX = x - dx;
    const standY = y - dy;
    const standZ = z - dz;
    if (standable(W, standX, standY, standZ) && (!reach || reach.has(standX + N * (standZ + N * standY)))) return true;
  }
  return false;
}

/** The most cells a reach flood takes in, so a huge open world can't make it run on and on. */
const REACH_FLOOD_LIMIT = 250000;

/**
 * Starts working out everywhere anyone can walk to from the cells in `starts`, for W.reach. The flood runs a slice
 * at a time (continueReachFlood), because flooding a whole map took a noticeable pause every few seconds while
 * digging. Until it finishes, the previous W.reach stays in use.
 */
function startReachFlood(W, starts) {
  const N = W.N;
  const reached = new Set();
  const queue = [];
  for (const [x, y, z] of starts) {
    const cell = x + N * (z + N * y);
    if (reached.has(cell)) continue;
    reached.add(cell);
    queue.push(cell);
  }
  W.reachFlood = { reached, queue, next: 0, moveCells: new Int32Array(MAX_MOVES), moveCosts: new Float64Array(MAX_MOVES) };
}

/**
 * Takes up to `cellBudget` more cells into the reach flood (breadth first: only which cells can be reached
 * matters, not the cheapest way there). When it is done, sets W.reach and returns true.
 */
function continueReachFlood(W, cellBudget) {
  const flood = W.reachFlood;
  if (!flood) return true;
  const { reached, queue, moveCells, moveCosts } = flood;
  // listMoves also reports climbing costs, which a flood ignores
  const climbs = moveCosts;
  for (let taken = 0; taken < cellBudget && flood.next < queue.length; taken++) {
    const [x, y, z] = cellPosition(W.N, queue[flood.next++]);
    const moveCount = listMoves(W, x, y, z, moveCells, moveCosts, climbs);
    for (let move = 0; move < moveCount; move++) {
      const cell = moveCells[move];
      if (reached.has(cell) || reached.size >= REACH_FLOOD_LIMIT) continue;
      reached.add(cell);
      queue.push(cell);
    }
  }
  if (flood.next < queue.length) return false;
  W.reach = reached;
  W.reachFlood = null;
  return true;
}

/** Sets W.reach to every cell anyone can currently walk to from the cells in `starts`, all at once. */
function floodReach(W, starts) {
  startReachFlood(W, starts);
  continueReachFlood(W, Infinity);
}

/**
 * Top-down digging: block (x, y, z) may be dug only once no higher marked block in its 3x3 columns is still
 * workable. Blocks nobody can reach, or currently judged unsafe, don't hold it up.
 */
function topFirst(W, x, y, z) {
  const N = W.N;
  const layerSize = N * N;
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const columnX = x + dx;
      const columnZ = z + dz;
      if (columnX < 0 || columnZ < 0 || columnX >= N || columnZ >= N) continue;
      const column = columnX + N * columnZ;
      for (let higher = W.desTop[column]; higher > y; higher--) {
        const block = column + layerSize * higher;
        if (W.des[block] && !isBad(W, block) && workable(W, columnX, higher, columnZ)) return false;
      }
    }
  }
  return true;
}

/**
 * Digs out block (x, y, z): it becomes air, the surface height and sky light are updated, things standing on it
 * fall, a berry bush on it is lost, and it may drop an item. Returns the block id dug, or 0 if it can't be dug.
 */
function dig(W, x, y, z) {
  const N = W.N;
  const block = x + N * (z + N * y);
  const blockId = W.vox[block];
  if (!minable(blockId)) return 0;

  W.vox[block] = AIR;
  if (OP[blockId]) skyDug(W, x, y, z);
  if (W.bad) W.bad.delete(block);
  W.decor.delete(block);
  W.shut.delete(block);
  setDes(W, block, false);

  // the column's surface height drops if this was the top solid block
  const column = x + N * z;
  if (y >= W.hm[column]) {
    let top = y;
    while (top > 0 && !OP[W.vox[x + N * (z + N * top)]]) top--;
    W.hm[column] = top;
  }

  // whatever stood on the block: a bush is lost, a stockpile tile goes, and items fall
  const above = block + N * N;
  const slot = W.slots.get(above);
  const falling = [];
  const bush = W.bushAt && W.bushAt.get(above);
  if (bush) {
    bush.gone = true;
    W.bushAt.delete(above);
    W.bushDirty = true;
  }
  if (slot) {
    W.slots.delete(above);
    for (const item of slot.items) {
      item.pile = false;
      falling.push(item);
    }
  }
  const loose = W.itemAt.get(above);
  if (loose) {
    W.itemAt.delete(above);
    falling.push(...loose);
  }
  for (const item of falling) {
    item.y = settle(W, item.x, item.y, item.z);
    placeAt(W, item);
  }

  // the drop is decided by a hash of the position, so the same world always gives the same items
  const drop = DROP[blockId];
  if (drop && (drop.chance >= 1 || rnd3(x, y, z, W.seed) >= 1 - drop.chance)) addItem(W, drop.item, x, y, z);
  return blockId;
}

// Dig safety. Digging block B can only remove the walkable cell on top of B, and every path through that cell
// enters and leaves through its neighbours, which sit from B's level up to two above it. So if every neighbouring
// cell that was reachable before is still reachable afterwards, nothing anywhere gets cut off.

/** The walkable cells around block `blockPosition` ([x, y, z]) that a path through it could use. */
function localCells(W, blockPosition) {
  const N = W.N;
  const cells = [];
  for (let dy = -1; dy <= 2; dy++) {
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = blockPosition[0] + dx;
        const y = blockPosition[1] + dy;
        const z = blockPosition[2] + dz;
        if (walkable(W, x, y, z)) cells.push(x + N * (z + N * y));
      }
    }
  }
  return cells;
}

/** Which of the cells in `cells` can be reached from `start`, searching at most `limit` cells. */
function reachable(W, start, cells, limit) {
  const N = W.N;
  const wanted = new Set(cells);
  const found = new Set();
  if (!wanted.size) return found;
  search(W, start, (x, y, z) => {
    const cell = x + N * (z + N * y);
    if (wanted.has(cell)) {
      found.add(cell);
      if (found.size === wanted.size) return true;
    }
    return false;
  }, null, limit);
  return found;
}

/**
 * Whether a worker at `start` can dig block `blockPosition` without stranding anyone: every neighbouring cell
 * reachable now must still be reachable with the block gone. Checked when the job is chosen and again when the
 * dig completes, because two separately safe digs can together cut someone off.
 */
function safeDig(W, start, blockPosition) {
  const N = W.N;
  const block = blockPosition[0] + N * (blockPosition[2] + N * blockPosition[1]);
  const original = W.vox[block];
  const reachableBefore = reachable(W, start, localCells(W, blockPosition), 5000);
  // try the dig, compare, and put the block back
  W.vox[block] = AIR;
  const mustStayReachable = localCells(W, blockPosition).filter((cell) => reachableBefore.has(cell) || cell === block);
  const safe = reachable(W, start, mustStayReachable, 5000).size === mustStayReachable.length;
  W.vox[block] = original;
  return safe;
}

/** How long (ms) a block judged unsafe to dig is skipped before being checked again. */
const UNSAFE_RECHECK_MS = 4000;

/** Whether block `block` was judged unsafe to dig within the last UNSAFE_RECHECK_MS. */
function isBad(W, block) {
  const judgedAt = W.bad && W.bad.get(block);
  return judgedAt !== undefined && (W.now || 0) - judgedAt < UNSAFE_RECHECK_MS;
}

/**
 * Whether any block within reach of someone standing in cell (x, y, z) could be marked for digging: a quick test
 * on W.desTop (the highest mark in each column) that lets the work search skip the 26-block check almost
 * everywhere, since most of what a search floods is nowhere near a dig.
 */
function marksNearby(W, x, y, z) {
  const N = W.N;
  const lowestReachable = y - 1;
  for (let columnZ = Math.max(0, z - 1); columnZ <= Math.min(N - 1, z + 1); columnZ++) {
    for (let columnX = Math.max(0, x - 1); columnX <= Math.min(N - 1, x + 1); columnX++) {
      if (W.desTop[columnX + N * columnZ] >= lowestReachable) return true;
    }
  }
  return false;
}

/** Whether tree `tree` is marked and standing, and free for person `me` to fell. */
function treeJobOpen(tree, me) {
  return tree.mark && !tree.gone && !tree.state && (tree.claim == null || tree.claim === me);
}

/** Whether bush `bush` is marked and ripe, and free for person `me` to pick. */
function bushJobOpen(bush, me) {
  return bush.mark && bush.ripe && !bush.gone && (bush.claim == null || bush.claim === me);
}

/** Whether marked block `block` is free for person `me` to dig: nobody else claimed it, and it isn't judged unsafe. */
function digJobOpen(W, block, me) {
  const claim = W.claim.get(block);
  return (claim === undefined || claim === me) && !isBad(W, block);
}

/**
 * Whether there is any job person `me` could take at all, wherever it is: a free marked block, tree or bush. When
 * there is none, a search for work would flood everywhere they can reach and find nothing, which is the most
 * expensive search there is; a leftover block judged unsafe used to set one off every few seconds per person.
 */
function anyWorkFor(W, me) {
  for (const block of W.desSet) if (digJobOpen(W, block, me)) return true;
  return W.trees.some((tree) => treeJobOpen(tree, me)) || W.bushes.some((bush) => bushJobOpen(bush, me));
}

/** At most this many expensive safety checks per search for work, so one search can't stall a frame. */
const SAFETY_CHECKS_PER_SEARCH = 16;

/**
 * Goal test for "find me work", for search(). From each cell it looks for a job person `me` could do standing
 * there: a marked block to dig, a marked tree to fell, or a ripe marked bush to pick. `occupied` holds the cells
 * people stand in (nobody digs the block under someone). With `preferBlock`, only blocks it accepts count and
 * trees and bushes are skipped (used to keep people on their own strip of a big dig).
 *
 * A dig is workable when nobody else claimed it, nobody stands on it, nothing marked above it nearby, and digging
 * it strands no one.
 *
 * When no job is left that any cell could still offer, it returns GIVE_UP so the search stops: once every open
 * block has been judged unsafe (or no safety checks are left this search), and there are no trees or bushes to
 * take. Without that, a leftover block judged unsafe made each person flood the whole map every few seconds.
 */
function workGoal(W, me, occupied, preferBlock) {
  const N = W.N;
  const layerSize = N * N;
  const unsafe = W.bad || (W.bad = new Map());
  let safetyChecks = 0;
  // nothing a search does changes trees or bushes, so look once whether any is worth checking for
  const treesToCheck = !preferBlock && W.trees.some((tree) => treeJobOpen(tree, me));
  const bushesToCheck = !preferBlock && W.bushes.some((bush) => bushJobOpen(bush, me));
  // open blocks this search could still hand out: ones that need a safety check, and ones forced ("Dig anyway")
  let uncheckedOpen = 0;
  let forcedOpen = 0;
  for (const block of W.desSet) {
    if (!digJobOpen(W, block, me) || (preferBlock && !preferBlock(block))) continue;
    if (W.force && W.force.has(block)) forcedOpen++;
    else uncheckedOpen++;
  }
  const nothingLeft = () =>
    !treesToCheck && !bushesToCheck && !forcedOpen && (!uncheckedOpen || safetyChecks >= SAFETY_CHECKS_PER_SEARCH);

  /** A block person `me` could dig standing in cell (x, y, z), as a job, or null. */
  function digJobFrom(x, y, z) {
    for (const [dx, dy, dz] of REACH) {
      const blockX = x + dx;
      const blockY = y + dy;
      const blockZ = z + dz;
      if (blockX < 0 || blockZ < 0 || blockX >= N || blockZ >= N || blockY < 0 || blockY >= H) continue;
      const block = blockX + N * (blockZ + N * blockY);
      if (!W.des[block] || !digJobOpen(W, block, me)) continue;
      if (preferBlock && !preferBlock(block)) continue;
      if (occupied.has(block + layerSize)) continue; // someone stands on it
      if (!topFirst(W, blockX, blockY, blockZ)) continue;
      if (!(W.force && W.force.has(block))) {
        if (safetyChecks >= SAFETY_CHECKS_PER_SEARCH) continue;
        safetyChecks++;
        if (!safeDig(W, [x, y, z], [blockX, blockY, blockZ])) {
          unsafe.set(block, W.now || 0);
          uncheckedOpen--;
          continue;
        }
      }
      return { type: 'mine', i: block, b: [blockX, blockY, blockZ] };
    }
    return null;
  }

  return (x, y, z) => {
    if (nothingLeft()) return GIVE_UP;
    // nobody works from the water
    if (swimmable(W, x, y, z)) return null;
    // nor stands on a block someone else is about to dig
    const floor = x + N * (z + N * (y - 1));
    const floorClaim = W.claim.get(floor);
    if (floorClaim !== undefined && floorClaim !== me) return null;

    if (marksNearby(W, x, y, z)) {
      const job = digJobFrom(x, y, z);
      if (job) return job;
    }

    if (treesToCheck) {
      for (const [dx, dz] of D8) {
        const tree = treeAt(W, x + dx, z + dz);
        if (tree && treeJobOpen(tree, me) && Math.abs(tree.y - y) <= 1) return { type: 'fell', t: tree };
      }
    }

    if (bushesToCheck) {
      for (const [dx, dy, dz] of GRAB) {
        const bush = W.bushAt.get(x + dx + N * (z + dz + N * (y + dy)));
        if (bush && bushJobOpen(bush, me)) return { type: 'forage', b: bush };
      }
    }
    return null;
  };
}

/**
 * Goal test for "find a loose item to haul": an item within reach that nobody is fetching, isn't being skipped
 * (skip time after `now`), and, with `typesWithRoom`, is of a type the stockpiles have room for.
 */
function itemGoal(W, now, typesWithRoom) {
  const N = W.N;
  return (x, y, z) => {
    if (swimmable(W, x, y, z)) return null;
    for (const [dx, dy, dz] of GRAB) {
      const itemX = x + dx;
      const itemY = y + dy;
      const itemZ = z + dz;
      if (itemX < 0 || itemZ < 0 || itemX >= N || itemZ >= N || itemY < 0 || itemY >= H) continue;
      const loose = W.itemAt.get(itemX + N * (itemZ + N * itemY));
      if (!loose) continue;
      for (const item of loose) {
        if (!item.res && item.skip <= now && (!typesWithRoom || typesWithRoom.has(item.type))) return { type: 'pick', it: item };
      }
    }
    return null;
  };
}

/**
 * Goal test for "find a stockpile tile for an item of `type`". With `sameTypeOnly`, only tiles already holding or
 * reserved for that type count (haulers fill partly used tiles first).
 */
function slotGoal(W, type, sameTypeOnly) {
  const N = W.N;
  return (x, y, z) => {
    const cell = x + N * (z + N * y);
    const slot = W.slots.get(cell);
    return slot && accepts(slot, type) && (!sameTypeOnly || slotType(slot) === type) ? { type: 'drop', k: cell, sl: slot } : null;
  };
}

export { initWorldState, setDes, workable, floodReach, startReachFlood, continueReachFlood, topFirst, dig, localCells, reachable, safeDig, isBad, anyWorkFor, workGoal, itemGoal, slotGoal };
