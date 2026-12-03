// Where people can stand and how they get there.
//
// People occupy one cell (headroom is one block). They can stand on top of any solid block, swim on the top layer
// of water, step up or down at most one block, and move diagonally only on the level, without cutting corners.
import { CFG } from '../config.js';
import { AIR, H, OP, PASS, WATER } from '../world/blocks.js';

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

/**
 * Whether someone can stand in cell (x, y, z): it is air (or a door), the block below is solid, and no tree stands
 * there.
 */
function standable(W, x, y, z) {
  const N = W.N;
  if (x < 0 || z < 0 || x >= N || z >= N || y < 1 || y >= H) return false;
  const cell = x + N * (z + N * y);
  if (!PASS[W.vox[cell]] || !OP[W.vox[cell - N * N]]) return false;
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
o * The bookkeeping for one search: for each cell it touched, the cheapest cost found so far, the cell it came from,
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
    // the moves out of the cell being expanded (listMoves)
    this.moveCells = new Int32Array(MAX_MOVES);
    this.moveCosts = new Float64Array(MAX_MOVES);
    this.moveClimbs = new Float64Array(MAX_MOVES);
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

/** What a goal test returns when no cell left to search could match. */
const GIVE_UP = Symbol('give up');

/** The three height changes tried for each horizontal move: level first, then up, then down. */
const HEIGHT_STEPS = [0, 1, -1];

/**
 * Finds the cheapest route from cell `start` ([x, y, z]) to the first cell where `isGoal(x, y, z)` returns
 * something truthy. With a `target` cell it is A* (searching toward the target first); with target null it is
 * Dijkstra, which finds the nearest goal in every direction. Gives up after expanding `limit` cells.
 *
 * Returns { path, end, res } (the cells to walk, not including the start; the goal cell; and what isGoal
 * returned there), or null if no goal is reachable. A goal test that knows nothing further can match returns
 * GIVE_UP, which ends the search with null at once instead of flooding on.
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

// What a move can end in: a cell someone can't be in, one they stand in, or one they swim in.
const BLOCKED = 0;
const STAND = 1;
const SWIM = 2;

/** The most moves out of one cell: four straight ones on three heights, and four diagonals on the level. */
const MAX_MOVES = 16;

// whether each straight move on the level (D8's first four) can be made, for the diagonal corner rule
const levelOpen = [false, false, false, false];

/**
 * standable() and swimmable() in one, for height y of column `column` (known to be on the map), with the height
 * of the tree standing in that column (-1 if none).
 */
function cellKind(W, column, y, treeHeight) {
  if (y < 1 || y >= H) return BLOCKED;
  const layerSize = W.N * W.N;
  const cell = column + layerSize * y;
  if (!PASS[W.vox[cell]]) return BLOCKED;
  const below = W.vox[cell - layerSize];
  if (OP[below]) return treeHeight === y ? BLOCKED : STAND;
  return swimmingAllowed && below === WATER ? SWIM : BLOCKED;
}

/**
 * Every move someone in cell (x, y, z) can make: writes the cells they can move to into `cells`, what each costs
 * across into `costs` and what it costs to climb or descend into `climbs` (all at least MAX_MOVES long; kept apart
 * so search() adds them to its running total in a fixed order, which keeps ties breaking the same way), and returns
 * how many there are. The movement rules live here,
 * shared by search() and floods: step up or down at most one block, diagonals only on the level and not past a
 * corner someone couldn't be in, swimming costs SWIM_COST times as much. In D8 order, level first, then up, then
 * down, which decides how search() breaks ties.
 */
function listMoves(W, x, y, z, cells, costs, climbs) {
  const N = W.N;
  const layerSize = N * N;
  const vox = W.vox;
  // stepping up needs room above your head where you stand now
  const headroom = y + 1 < H && !OP[vox[x + N * z + layerSize * (y + 1)]];
  let count = 0;
  for (let move = 0; move < D8.length; move++) {
    const [dx, dz, stepCost] = D8[move];
    const diagonal = move >= 4;
    if (!diagonal) levelOpen[move] = false;
    const nx = x + dx;
    const nz = z + dz;
    if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
    if (diagonal && !(levelOpen[dx > 0 ? 0 : 1] && levelOpen[dz > 0 ? 2 : 3])) continue;
    const column = nx + N * nz;
    const treeNumber = W.tgrid[column];
    const treeHeight = treeNumber ? W.trees[treeNumber - 1].y : -1;

    for (const dy of HEIGHT_STEPS) {
      if (diagonal && dy) break;
      const kind = cellKind(W, column, y + dy, treeHeight);
      if (kind === BLOCKED) continue;
      if (dy === 0 && !diagonal) levelOpen[move] = true;
      if (dy === 1 && !headroom) continue;
      // stepping down needs the space at your current height in front of you to be clear
      if (dy === -1 && OP[vox[column + layerSize * y]]) continue;
      cells[count] = column + layerSize * (y + dy);
      costs[count] = kind === SWIM ? stepCost * SWIM_COST : stepCost;
      climbs[count] = dy > 0 ? STEP_UP_COST : dy < 0 ? STEP_DOWN_COST : 0;
      count++;
    }
  }
  return count;
}

/** Cell number `cell` as [x, y, z], in a world of size N. */
function cellPosition(N, cell) {
  const layerSize = N * N;
  const y = Math.floor(cell / layerSize);
  const rest = cell - y * layerSize;
  const z = Math.floor(rest / N);
  return [rest - z * N, y, z];
}

function runSearch(W, tables, start, isGoal, target, limit) {
  const N = W.N;
  const moveCells = tables.moveCells;
  const moveCosts = tables.moveCosts;
  const moveClimbs = tables.moveClimbs;

  // estimated remaining cost: octile distance across, plus a little for each level of height difference
  const estimate = target
    ? (x, y, z) => {
        const dx = Math.abs(x - target[0]);
        const dz = Math.abs(z - target[2]);
        return dx + dz - 0.586 * Math.min(dx, dz) + Math.abs(y - target[1]) * 0.5;
      }
    : () => 0;

  const startCell = start[0] + N * (start[2] + N * start[1]);
  tables.costs[tables.slotFor(startCell)] = 0;
  tables.push(startCell, estimate(start[0], start[1], start[2]));
  let expanded = 0;

  while (tables.heapSize && expanded++ < limit) {
    const cell = tables.pop();
    const slot = tables.find(cell);
    if (tables.done[slot]) continue;
    tables.done[slot] = 1;
    const costHere = tables.costs[slot];
    const [x, y, z] = cellPosition(N, cell);

    const result = isGoal(x, y, z);
    if (result === GIVE_UP) return null;
    if (result) {
      const path = [];
      for (let step = cell; step !== startCell; step = tables.parents[tables.find(step)]) path.push(cellPosition(N, step));
      return { path: path.reverse(), end: [x, y, z], res: result };
    }

    const moveCount = listMoves(W, x, y, z, moveCells, moveCosts, moveClimbs);
    for (let move = 0; move < moveCount; move++) {
      const next = moveCells[move];
      const nextSlot = tables.slotFor(next);
      if (tables.done[nextSlot]) continue;
      const costThere = costHere + moveCosts[move] + moveClimbs[move];
      if (costThere < tables.costs[nextSlot]) {
        tables.costs[nextSlot] = costThere;
        tables.parents[nextSlot] = cell;
        const [nx, ny, nz] = cellPosition(N, next);
        tables.push(next, costThere + estimate(nx, ny, nz));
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

export { label, passable, treeAt, standable, swimmable, walkable, setSwim, canSwim, settle, D8, search, GIVE_UP, listMoves, cellPosition, MAX_MOVES, REACH, GRAB };
