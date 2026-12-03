// Where people can stand and how they get there.
//
// People occupy one cell (headroom is one block). They can stand on top of any solid block, swim on the top layer
// of water, step up or down at most one block, and move diagonally only on the level, without cutting corners.
import { CFG } from '../config.js';
import { AIR, H, OP, WATER } from '../world/blocks.js';

/**
 * Labels the map's dry, tree-free columns into connected regions, where neighbours differ in surface height by at
 * most one (a rough "where could someone walk" map). Sets W.lab (region per column, -1 if none) and W.big (the
 * largest region), which world setup uses to pick where the crew spawns.
 */
function label(W) {
  const N = W.N;
  const regionOf = new Int32Array(N * N).fill(-1);
  const toVisit = [];
  let nextRegion = 0;
  let largestRegion = -1;
  let largestSize = 0;

  for (let start = 0; start < N * N; start++) {
    if (regionOf[start] >= 0 || !passable(W, start % N, (start / N) | 0)) continue;
    let size = 0;
    toVisit.push(start);
    regionOf[start] = nextRegion;
    while (toVisit.length) {
      const column = toVisit.pop();
      const x = column % N;
      const z = (column / N) | 0;
      size++;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx;
        const nz = z + dz;
        if (!passable(W, nx, nz)) continue;
        const neighbour = nx + N * nz;
        if (regionOf[neighbour] >= 0 || Math.abs(W.hm[neighbour] - W.hm[column]) > 1) continue;
        regionOf[neighbour] = nextRegion;
        toVisit.push(neighbour);
      }
    }
    if (size > largestSize) {
      largestSize = size;
      largestRegion = nextRegion;
    }
    nextRegion++;
  }
  W.lab = regionOf;
  W.big = largestRegion;
}

/** Whether column (x, z) is on the map, at or above the water level, and has no tree. */
function passable(W, x, z) {
  if (x < 0 || z < 0 || x >= W.N || z >= W.N) return false;
  const column = x + W.N * z;
  return W.hm[column] >= W.sea && !W.tgrid[column];
}

/** The tree standing in column (x, z), or null. */
function treeAt(W, x, z) {
  if (x < 0 || z < 0 || x >= W.N || z >= W.N) return null;
  const treeNumber = W.tgrid[x + W.N * z];
  return treeNumber ? W.trees[treeNumber - 1] : null;
}

/** Whether someone can stand in cell (x, y, z): it is air, the block below is solid, and no tree stands there. */
function standable(W, x, y, z) {
  const N = W.N;
  if (x < 0 || z < 0 || x >= N || z >= N || y < 1 || y >= H) return false;
  const cell = x + N * (z + N * y);
  if (W.vox[cell] !== AIR || !OP[W.vox[cell - N * N]]) return false;
  const tree = treeAt(W, x, z);
  return !(tree && tree.y === y);
}

// Swimming can be switched off from the Debug sheet: then nothing is swimmable and every path stays on land.
let swimmingAllowed = true;
const setSwim = (allowed) => {
  swimmingAllowed = !!allowed;
};
const canSwim = () => swimmingAllowed;

/**
 * Whether cell (x, y, z) is on the top layer of water: air right above a water block. People swim across it
 * (slower), but can't stand, work or pick things up there.
 */
function swimmable(W, x, y, z) {
  const N = W.N;
  if (!swimmingAllowed || x < 0 || z < 0 || x >= N || z >= N || y < 1 || y >= H) return false;
  const cell = x + N * (z + N * y);
  return W.vox[cell] === AIR && W.vox[cell - N * N] === WATER;
}

/** Whether someone can be in cell (x, y, z) at all: standing on ground or swimming. */
const walkable = (W, x, y, z) => standable(W, x, y, z) || swimmable(W, x, y, z);

/** How much a swum step counts against a walked one when choosing a path (config/crew.json swimCost). */
const SWIM_COST = CFG.crew.swimCost;

/** The height something dropped at (x, y, z) comes to rest at: the first cell above solid ground, going down. */
function settle(W, x, y, z) {
  const N = W.N;
  while (y > 1 && !OP[W.vox[x + N * (z + N * (y - 1))]]) y--;
  return y;
}

/** The eight horizontal moves as [dx, dz, cost]: straight steps cost 1, diagonal ones the square root of 2. */
const D8 = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];

// Extra cost for climbing and descending a step, so flat routes are preferred.
const STEP_UP_COST = 0.6;
const STEP_DOWN_COST = 0.2;

/**
 * Finds the cheapest route from cell `start` ([x, y, z]) to the first cell where `isGoal(x, y, z)` returns
 * something truthy. With a `target` cell it is A* (searching toward the target first); with target null it is
 * Dijkstra, which finds the nearest goal in every direction. Gives up after expanding `limit` cells.
 *
 * Returns { path, end, res } (the cells to walk, not including the start; the goal cell; and what isGoal
 * returned there), or null if no goal is reachable.
 */
function search(W, start, isGoal, target, limit = 90000) {
  const N = W.N;
  const layerSize = N * N;
  const cellIndex = (x, y, z) => x + N * (z + N * y);
  const vox = W.vox;
  const costTo = new Map();
  const cameFrom = new Map();
  const done = new Set();

  // a binary min-heap of cells ordered by estimated total cost, as two parallel arrays
  const heapCells = [];
  const heapCosts = [];
  function push(cell, cost) {
    let n = heapCells.length;
    heapCells.push(cell);
    heapCosts.push(cost);
    while (n > 0) {
      const parent = (n - 1) >> 1;
      if (heapCosts[parent] <= heapCosts[n]) break;
      [heapCells[parent], heapCells[n]] = [heapCells[n], heapCells[parent]];
      [heapCosts[parent], heapCosts[n]] = [heapCosts[n], heapCosts[parent]];
      n = parent;
    }
  }
  function pop() {
    const top = heapCells[0];
    const lastCell = heapCells.pop();
    const lastCost = heapCosts.pop();
    if (heapCells.length) {
      heapCells[0] = lastCell;
      heapCosts[0] = lastCost;
      let n = 0;
      for (;;) {
        const left = 2 * n + 1;
        const right = left + 1;
        let smallest = n;
        if (left < heapCells.length && heapCosts[left] < heapCosts[smallest]) smallest = left;
        if (right < heapCells.length && heapCosts[right] < heapCosts[smallest]) smallest = right;
        if (smallest === n) break;
        [heapCells[smallest], heapCells[n]] = [heapCells[n], heapCells[smallest]];
        [heapCosts[smallest], heapCosts[n]] = [heapCosts[n], heapCosts[smallest]];
        n = smallest;
      }
    }
    return top;
  }

  // estimated remaining cost: octile distance across, plus a little for each level of height difference
  const estimate = target
    ? (x, y, z) => {
        const dx = Math.abs(x - target[0]);
        const dz = Math.abs(z - target[2]);
        return dx + dz - 0.586 * Math.min(dx, dz) + Math.abs(y - target[1]) * 0.5;
      }
    : () => 0;
  function cellPosition(cell) {
    const y = Math.floor(cell / layerSize);
    const rest = cell - y * layerSize;
    const z = Math.floor(rest / N);
    return [rest - z * N, y, z];
  }

  const startCell = cellIndex(start[0], start[1], start[2]);
  costTo.set(startCell, 0);
  push(startCell, estimate(start[0], start[1], start[2]));
  let expanded = 0;

  while (heapCells.length && expanded++ < limit) {
    const cell = pop();
    if (done.has(cell)) continue;
    done.add(cell);
    const [x, y, z] = cellPosition(cell);

    const result = isGoal(x, y, z);
    if (result) {
      const path = [];
      for (let step = cell; step !== startCell; step = cameFrom.get(step)) path.push(cellPosition(step));
      return { path: path.reverse(), end: [x, y, z], res: result };
    }

    const costHere = costTo.get(cell);
    for (const [dx, dz, stepCost] of D8) {
      const nx = x + dx;
      const nz = z + dz;
      for (const dy of [0, 1, -1]) {
        const ny = y + dy;
        const swimming = !standable(W, nx, ny, nz);
        if (swimming && !swimmable(W, nx, ny, nz)) continue;
        // diagonals only on the level, and not past a corner someone couldn't be in
        if (dx && dz && (dy || !walkable(W, x + dx, y, z) || !walkable(W, x, y, z + dz))) continue;
        // stepping up needs room above your head where you stand now
        if (dy === 1 && (y + 1 >= H || OP[vox[cellIndex(x, y + 1, z)]])) continue;
        // stepping down needs the space at your current height in front of you to be clear
        if (dy === -1 && OP[vox[cellIndex(nx, y, nz)]]) continue;

        const next = cellIndex(nx, ny, nz);
        if (done.has(next)) continue;
        const climbCost = dy > 0 ? STEP_UP_COST : dy < 0 ? STEP_DOWN_COST : 0;
        const costThere = costHere + (swimming ? stepCost * SWIM_COST : stepCost) + climbCost;
        if (!(costTo.get(next) <= costThere)) {
          costTo.set(next, costThere);
          cameFrom.set(next, cell);
          push(next, costThere + estimate(nx, ny, nz));
        }
      }
    }
  }
  return null;
}

/** Offsets of the cells a worker can dig from where they stand: neighbours within one block, never their own floor. */
const REACH = [];
/** Offsets of the cells a worker can pick things up from: every neighbour within one block, and their own cell. */
const GRAB = [];
for (let dy = -1; dy <= 1; dy++) {
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      GRAB.push([dx, dy, dz]);
      if (!(dx === 0 && dz === 0 && dy <= 0)) REACH.push([dx, dy, dz]);
    }
  }
}

export { label, passable, treeAt, standable, swimmable, walkable, setSwim, canSwim, settle, D8, search, REACH, GRAB };
