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
 * The bookkeeping for one search: for each cell it touched, the cheapest cost found so far, the cell it came from,
 * and whether it is done; plus the open list as a binary heap. Kept in typed arrays and reused from one search to
 * the next, because building Maps and Sets of thousands of cells per search was the biggest cost of the crew's
 * thinking (and fed the garbage collector).
 *
 * Cells live in an open-addressing hash table rather than in arrays covering the whole world, which at size 192
 * would take about 40 MB. A slot belongs to the current search only when its stamp matches `searchNumber`, so
 * starting a new search clears nothing.
 */
class SearchTables {
  constructor() {
    this.searchNumber = 0;
    this.allocateSlots(1 << 12);
    this.heapCells = new Int32Array(1 << 12);
    this.heapCosts = new Float64Array(1 << 12);
    this.heapSize = 0;
  }

  allocateSlots(capacity) {
    this.capacity = capacity;
    this.hashShift = 32 - Math.log2(capacity);
    this.keys = new Int32Array(capacity);
    this.stamps = new Uint32Array(capacity);
    this.costs = new Float64Array(capacity);
    this.parents = new Int32Array(capacity);
    this.done = new Uint8Array(capacity);
    this.used = 0;
  }

  /** Forgets the previous search. */
  begin() {
    this.searchNumber++;
    if (this.searchNumber === 0xffffffff) {
      this.stamps.fill(0);
      this.searchNumber = 1;
    }
    this.used = 0;
    this.heapSize = 0;
  }

  /** The slot holding `cell`, or -1 if this search hasn't touched it. */
  find(cell) {
    const mask = this.capacity - 1;
    for (let slot = Math.imul(cell, 0x9e3779b1) >>> this.hashShift; ; slot = (slot + 1) & mask) {
      if (this.stamps[slot] !== this.searchNumber) return -1;
      if (this.keys[slot] === cell) return slot;
    }
  }

  /** The slot holding `cell`, adding it (no cost yet, not done) if this search hasn't touched it. */
  slotFor(cell) {
    const mask = this.capacity - 1;
    let slot = Math.imul(cell, 0x9e3779b1) >>> this.hashShift;
    while (this.stamps[slot] === this.searchNumber) {
      if (this.keys[slot] === cell) return slot;
      slot = (slot + 1) & mask;
    }
    // keep the table at most half full so probes stay short
    if ((this.used + 1) * 2 > this.capacity) {
      this.grow();
      return this.slotFor(cell);
    }
    this.used++;
    this.stamps[slot] = this.searchNumber;
    this.keys[slot] = cell;
    this.costs[slot] = Infinity;
    this.parents[slot] = -1;
    this.done[slot] = 0;
    return slot;
  }

  /** Doubles the table, moving this search's cells across. */
  grow() {
    const old = { keys: this.keys, stamps: this.stamps, costs: this.costs, parents: this.parents, done: this.done };
    const oldCapacity = this.capacity;
    const searchNumber = this.searchNumber;
    this.allocateSlots(oldCapacity * 2);
    for (let oldSlot = 0; oldSlot < oldCapacity; oldSlot++) {
      if (old.stamps[oldSlot] !== searchNumber) continue;
      const slot = this.slotFor(old.keys[oldSlot]);
      this.costs[slot] = old.costs[oldSlot];
      this.parents[slot] = old.parents[oldSlot];
      this.done[slot] = old.done[oldSlot];
    }
  }

  /** Adds `cell` to the open list with estimated total cost `cost`. */
  push(cell, cost) {
    if (this.heapSize === this.heapCells.length) this.growHeap();
    const cells = this.heapCells;
    const costs = this.heapCosts;
    let n = this.heapSize++;
    cells[n] = cell;
    costs[n] = cost;
    while (n > 0) {
      const parent = (n - 1) >> 1;
      if (costs[parent] <= costs[n]) break;
      swap(cells, costs, parent, n);
      n = parent;
    }
  }

  /** Removes and returns the open cell with the lowest estimated total cost. */
  pop() {
    const cells = this.heapCells;
    const costs = this.heapCosts;
    const top = cells[0];
    const size = --this.heapSize;
    if (size) {
      cells[0] = cells[size];
      costs[0] = costs[size];
      let n = 0;
      for (;;) {
        const left = 2 * n + 1;
        const right = left + 1;
        let smallest = n;
        if (left < size && costs[left] < costs[smallest]) smallest = left;
        if (right < size && costs[right] < costs[smallest]) smallest = right;
        if (smallest === n) break;
        swap(cells, costs, smallest, n);
        n = smallest;
      }
    }
    return top;
  }

  growHeap() {
    const cells = new Int32Array(this.heapCells.length * 2);
    const costs = new Float64Array(this.heapCosts.length * 2);
    cells.set(this.heapCells);
    costs.set(this.heapCosts);
    this.heapCells = cells;
    this.heapCosts = costs;
  }
}

/** Swaps heap entries a and b. */
function swap(cells, costs, a, b) {
  const cell = cells[a];
  cells[a] = cells[b];
  cells[b] = cell;
  const cost = costs[a];
  costs[a] = costs[b];
  costs[b] = cost;
}

// One set of tables per level of nesting: a goal test may itself search (the work search checks dig safety with
// searches of its own), so a search borrows the tables for its depth and hands them back when it ends.
const tablePool = [];
let searchDepth = 0;

/** The three height changes tried for each horizontal move: level first, then up, then down. */
const HEIGHT_STEPS = [0, 1, -1];

/**
 * Finds the cheapest route from cell `start` ([x, y, z]) to the first cell where `isGoal(x, y, z)` returns
 * something truthy. With a `target` cell it is A* (searching toward the target first); with target null it is
 * Dijkstra, which finds the nearest goal in every direction. Gives up after expanding `limit` cells.
 *
 * Returns { path, end, res } (the cells to walk, not including the start; the goal cell; and what isGoal
 * returned there), or null if no goal is reachable.
 */
function search(W, start, isGoal, target, limit = 90000) {
  const tables = tablePool[searchDepth] || (tablePool[searchDepth] = new SearchTables());
  searchDepth++;
  try {
    tables.begin();
    return runSearch(W, tables, start, isGoal, target, limit);
  } finally {
    searchDepth--;
  }
}

function runSearch(W, tables, start, isGoal, target, limit) {
  const N = W.N;
  const layerSize = N * N;
  const cellIndex = (x, y, z) => x + N * (z + N * y);
  const vox = W.vox;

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
  tables.costs[tables.slotFor(startCell)] = 0;
  tables.push(startCell, estimate(start[0], start[1], start[2]));
  let expanded = 0;

  while (tables.heapSize && expanded++ < limit) {
    const cell = tables.pop();
    const slot = tables.find(cell);
    if (tables.done[slot]) continue;
    tables.done[slot] = 1;
    const costHere = tables.costs[slot];
    const [x, y, z] = cellPosition(cell);

    const result = isGoal(x, y, z);
    if (result) {
      const path = [];
      for (let step = cell; step !== startCell; step = tables.parents[tables.find(step)]) path.push(cellPosition(step));
      return { path: path.reverse(), end: [x, y, z], res: result };
    }

    for (const [dx, dz, stepCost] of D8) {
      const nx = x + dx;
      const nz = z + dz;
      for (const dy of HEIGHT_STEPS) {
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
        const nextSlot = tables.slotFor(next);
        if (tables.done[nextSlot]) continue;
        const climbCost = dy > 0 ? STEP_UP_COST : dy < 0 ? STEP_DOWN_COST : 0;
        const costThere = costHere + (swimming ? stepCost * SWIM_COST : stepCost) + climbCost;
        if (costThere < tables.costs[nextSlot]) {
          tables.costs[nextSlot] = costThere;
          tables.parents[nextSlot] = cell;
          tables.push(next, costThere + estimate(nx, ny, nz));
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
