// Job and zone tools: drag across the world to define a region, and the tool's job is applied to it on release.
import { CREW, JOBS, abort } from '../game/crew.js';
import { K, W, buildHeight, buildShape, buildType, cits, cut, depth, drag, set, tool } from '../game/state.js';
import { prevF, prevV } from '../render/gl.js';
import { boxFill, boxLines, rebuildMarks, rebuildSlots } from '../render/overlays.js';
import { markBuild, unmarkBuild } from '../sim/build.js';
import { BUILDS, ITEMS, accepts, newSlot, placeAt } from '../sim/items.js';
import { setDes } from '../sim/jobs.js';
import { standable, treeAt } from '../sim/path.js';
import { AIR, H, NAMES, OP, WATER, minable } from '../world/blocks.js';
import { renderCard } from './card.js';
import { closeSheets } from './sheets.js';
import { say, status } from './status.js';

/** Each tool's name, the verb for "lift your finger to ...", its drag colour, and the hint on its banner. */
const TOOLINFO = {
  dig: {
    name: 'Dig',
    verb: 'dig',
    col: [1, 0.45, 0.12],
    hint: () => `Drag across the ground to dig ${depth} layer${depth > 1 ? 's' : ''} down from the surface (or from the cut level)`,
  },
  flatten: {
    name: 'Flatten',
    verb: 'flatten',
    col: [1, 0.45, 0.12],
    hint: () => 'Start the drag on the level to keep; everything above it in the area gets dug out',
  },
  build: {
    name: 'Build',
    verb: 'build',
    col: [0.45, 0.78, 1],
    hint: () =>
      `Drag across the ground to build ${builtName()} ${buildHeight} high` + (buildShape === 'outline' ? ', around the edges only' : ''),
  },
  fell: { name: 'Fell trees', verb: 'mark trees', col: [0.45, 0.85, 0.35], hint: () => 'Drag over trees to mark them for felling' },
  forage: {
    name: 'Forage',
    verb: 'mark bushes',
    col: [0.85, 0.3, 0.45],
    hint: () => 'Drag over berry bushes; people keep picking them each time they regrow',
  },
  cancel: { name: 'Cancel jobs', verb: 'cancel', col: [0.95, 0.3, 0.3], hint: () => 'Drag over marked blocks, trees, bushes or blocks to build to unmark them' },
  pile: { name: 'Stockpile', verb: 'lay tiles', col: [0.95, 0.72, 0.35], hint: () => 'Drag across flat ground; tiles go on the level where you start' },
  unzone: { name: 'Remove zone', verb: 'remove tiles', col: [0.95, 0.3, 0.3], hint: () => 'Drag over stockpile tiles to remove them' },
};

/** What the Build tool builds, in words: "stone bricks" or "wooden planks". */
const builtName = () => NAMES[BUILDS[buildType]].toLowerCase();

/** Switches to tool `name` ('inspect' for none). Any other tool clears the selection and closes the sheets. */
function setTool(name) {
  set.tool(name);
  set.drag(null);
  prevV.n = prevF.n = 0;
  document.querySelectorAll('[data-tool]').forEach((button) => button.classList.toggle('on', button.dataset.tool === name));
  if (name !== 'inspect') {
    set.sel(null);
    closeSheets();
  }
  renderCard();
}

/** The columns between two picked blocks, as { x0, x1, z0, z1 } (inclusive). */
function rectOf(a, b) {
  return { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) };
}

/** The highest solid block in column (x, z) at or below the cut level, or -1 if it is under water. */
function colTop(x, z) {
  const N = W.N;
  const top = Math.min(cut, H - 1);
  let y = top;
  while (y > 0 && !OP[W.vox[x + N * (z + N * y)]]) y--;
  if (y < top && W.vox[x + N * (z + N * (y + 1))] === WATER) return -1;
  return y;
}

/**
 * A deep dig keeps a one-block-wide staircase along the edge nearest the crew, so nobody ends up stranded at the
 * bottom. Returns a Map from column (x + N*z) to how many blocks deep that step is dug (1, 2, ...); columns not in
 * it are dug to the full depth.
 */
function stairPlan(rect) {
  const N = W.N;
  // the crew's average position, which decides which edge and end the stairs start from
  const home = cits.length
    ? cits.reduce((sum, person) => [sum[0] + person.c[0] / cits.length, sum[1] + person.c[2] / cits.length], [0, 0])
    : [rect.x0, rect.z0];
  const width = rect.x1 - rect.x0 + 1;
  const length = rect.z1 - rect.z0 + 1;
  const steps = new Map();
  if (depth < 2 || width * length < 4) return steps;
  const alongX = width >= length;
  const edgeLength = alongX ? width : length;
  const stepCount = Math.min(depth - 1, edgeLength - 1);
  if (stepCount < 1) return steps;
  // which long edge (nearer the crew), and which end of it the top step is at (also nearer the crew)
  const nearLowEdge = alongX ? Math.abs(home[1] - rect.z0) <= Math.abs(home[1] - rect.z1) : Math.abs(home[0] - rect.x0) <= Math.abs(home[0] - rect.x1);
  const fromStart = alongX ? Math.abs(home[0] - rect.x0) <= Math.abs(home[0] - rect.x1) : Math.abs(home[1] - rect.z0) <= Math.abs(home[1] - rect.z1);
  for (let step = 1; step <= stepCount; step++) {
    const offset = fromStart ? step - 1 : edgeLength - step;
    const x = alongX ? rect.x0 + offset : nearLowEdge ? rect.x0 : rect.x1;
    const z = alongX ? (nearLowEdge ? rect.z0 : rect.z1) : rect.z0 + offset;
    steps.set(x + N * z, step);
  }
  return steps;
}

/** Applies the active tool to the region dragged from block a to block b. */
function applyRegion(a, b) {
  const rect = rectOf(a, b);
  const region = { rect, count: 0, overLimit: false };
  const forEachColumn = (visit) => {
    for (let z = rect.z0; z <= rect.z1; z++) for (let x = rect.x0; x <= rect.x1; x++) visit(x, z);
  };
  const inRect = (thing) => thing.x >= rect.x0 && thing.x <= rect.x1 && thing.z >= rect.z0 && thing.z <= rect.z1;
  const mark = digMarker(region);

  if (tool === 'dig') digRegion(region, forEachColumn, mark);
  else if (tool === 'build') buildRegion(region, forEachColumn);
  else if (tool === 'flatten') {
    const level = Math.min(a.y, b.y);
    const top = Math.min(cut, H - 1);
    forEachColumn((x, z) => {
      for (let y = level + 1; y <= top; y++) mark(x, y, z);
    });
    say(region.count ? `Marked ${region.count} blocks to clear down to level ${level}` : 'Nothing above that level');
  } else if (tool === 'fell') {
    for (const tree of W.trees) {
      if (tree.gone || tree.state || tree.mark || !inRect(tree)) continue;
      tree.mark = true;
      region.count++;
    }
    const n = region.count;
    say(n ? `Marked ${n} tree${n > 1 ? 's' : ''} to fell` : 'No trees there');
  } else if (tool === 'forage') {
    for (const bush of W.bushes) {
      if (bush.gone || bush.mark || !inRect(bush)) continue;
      bush.mark = true;
      region.count++;
    }
    W.bushDirty = true;
    const n = region.count;
    say(n ? `Marked ${n} berry bush${n > 1 ? 'es' : ''} for foraging` : 'No berry bushes there');
  } else if (tool === 'cancel') cancelRegion(region, forEachColumn, inRect);
  else if (tool === 'pile') layStockpile(region, forEachColumn, a.y + 1);
  else if (tool === 'unzone') removeStockpile(region);

  if (region.overLimit) say(`Job limit reached (${JOBS.maxMarkedBlocks.toLocaleString()} blocks)`);
  for (const person of cits) person.scan = person.miss = 0;
  rebuildMarks();
  rebuildSlots();
  status();
}

/**
 * A function that marks block (x, y, z) for digging, if it can be dug and isn't already marked or holding up a tree.
 * A big region is split into strips along its longer side, one per person (W.part), so the crew spreads out.
 */
function digMarker(region) {
  const { rect } = region;
  const N = W.N;
  const group = ++W.gid;
  const area = (rect.x1 - rect.x0 + 1) * (rect.z1 - rect.z0 + 1);
  const alongX = rect.x1 - rect.x0 >= rect.z1 - rect.z0;
  const strips = Math.min(CREW, Math.max(1, Math.floor(area / JOBS.sectorArea)));
  const length = alongX ? rect.x1 - rect.x0 + 1 : rect.z1 - rect.z0 + 1;
  return (x, y, z) => {
    const cell = x + N * (z + N * y);
    const tree = treeAt(W, x, z);
    if (!minable(W.vox[cell]) || W.des[cell] || (tree && tree.y === y + 1)) return;
    if (W.desSet.size >= JOBS.maxMarkedBlocks) {
      region.overLimit = true;
      return;
    }
    setDes(W, cell, true);
    if (strips > 1) {
      const strip = Math.min(strips - 1, Math.floor(((alongX ? x - rect.x0 : z - rect.z0) * strips) / length));
      W.part.set(cell, group * 8 + strip);
    }
    region.count++;
  };
}

/** Dig: marks `depth` blocks down from the top of each column (less along the planned staircase). */
function digRegion(region, forEachColumn, mark) {
  const N = W.N;
  const stairs = stairPlan(region.rect);
  W.stairs = stairs.size || W.stairs;
  forEachColumn((x, z) => {
    const top = colTop(x, z);
    if (top < 1) return;
    const columnDepth = stairs.get(x + N * z) || depth;
    for (let y = top; y > top - columnDepth && y > 0; y--) mark(x, y, z);
  });
  const n = region.count;
  say(n ? `Marked ${n} blocks to dig` + (stairs.size ? `, keeping a ${stairs.size}-step staircase` : '') : 'Nothing diggable there');
}

/**
 * Build: marks `buildHeight` cells above the ground in each column (only the edge columns for walls), from the top
 * at or below the cut level, stopping at anything in the way: a block, a tree, a bush or a stockpile tile.
 */
function buildRegion(region, forEachColumn) {
  const { rect } = region;
  const N = W.N;
  forEachColumn((x, z) => {
    const inside = x > rect.x0 && x < rect.x1 && z > rect.z0 && z < rect.z1;
    if (buildShape === 'outline' && inside) return;
    const top = colTop(x, z);
    if (top < 1) return;
    const tree = treeAt(W, x, z);
    for (let y = top + 1; y <= top + buildHeight && y < H; y++) {
      const cell = x + N * (z + N * y);
      if (W.vox[cell] !== AIR || (tree && y >= tree.y) || W.bushAt.has(cell) || W.slots.has(cell)) break;
      if (W.build.size >= JOBS.maxMarkedBlocks) {
        region.overLimit = true;
        return;
      }
      if (markBuild(W, cell, buildType)) region.count++;
    }
  });
  const n = region.count;
  if (!n) {
    say('Nothing to build on there');
    return;
  }
  const inStock = W.items.some((item) => item.type === buildType);
  const where = buildType === 'logs' ? 'fell trees' : 'dig stone';
  say(`Marked ${n} to build` + (inStock ? '' : ` · no ${ITEMS[buildType].name.toLowerCase()} yet: ${where}`));
}

/** Cancel: unmarks bushes, blocks, cells to build and standing trees in the region. */
function cancelRegion(region, forEachColumn, inRect) {
  const N = W.N;
  for (const bush of W.bushes) {
    if (!bush.mark || !inRect(bush)) continue;
    bush.mark = false;
    bush.claim = null;
    region.count++;
    W.bushDirty = true;
  }
  forEachColumn((x, z) => {
    for (let y = 0; y < H; y++) {
      const cell = x + N * (z + N * y);
      if (setDes(W, cell, false)) region.count++;
      if (unmarkBuild(W, cell)) region.count++;
    }
  });
  for (const tree of W.trees) {
    if (!tree.mark || tree.state || !inRect(tree)) continue;
    tree.mark = false;
    region.count++;
  }
  const n = region.count;
  say(`Cancelled ${n} job${n === 1 ? '' : 's'}`);
}

/** Stockpile: lays tiles on open ground at level y. Loose items already there go onto the new tile if they fit. */
function layStockpile(region, forEachColumn, y) {
  forEachColumn((x, z) => {
    const cell = K(x, y, z);
    if (!standable(W, x, y, z) || W.slots.has(cell) || W.bushAt.has(cell)) return;
    const slot = newSlot();
    W.slots.set(cell, slot);
    region.count++;
    const loose = W.itemAt.get(cell);
    if (!loose || !loose.length) return;
    for (const item of loose.slice()) {
      if (!accepts(slot, item.type)) continue;
      loose.splice(loose.indexOf(item), 1);
      slot.items.push(item);
      item.pile = true;
    }
    if (!loose.length) W.itemAt.delete(cell);
  });
  say(region.count ? `Stockpile: ${region.count} tiles at level ${y}` : 'No open flat ground at that level');
}

/** Remove zone: takes up the stockpile tiles in the region (not ones a hauler is heading to); their items stay. */
function removeStockpile(region) {
  const { rect } = region;
  const N = W.N;
  for (const [cell, slot] of [...W.slots]) {
    const y = Math.floor(cell / (N * N));
    const rest = cell - y * N * N;
    const z = Math.floor(rest / N);
    const x = rest - z * N;
    if (x < rect.x0 || x > rect.x1 || z < rect.z0 || z > rect.z1 || slot.res) continue;
    W.slots.delete(cell);
    for (const item of slot.items) placeAt(W, item);
    region.count++;
  }
  const n = region.count;
  say(`Removed ${n} stockpile tile${n === 1 ? '' : 's'}`);
}

/** Shows the region being dragged as a box of the height the tool will affect, and its size on the card. */
function preview() {
  if (!drag) return;
  const { a, b } = drag;
  const rect = rectOf(a, b);
  const low = Math.min(a.y, b.y);
  const high = Math.max(a.y, b.y);
  let bottom;
  let top;
  if (tool === 'dig') {
    bottom = low - depth + 1;
    top = high + 1;
  } else if (tool === 'flatten') {
    bottom = low + 1;
    top = Math.max(high + 1, low + 4);
  } else if (tool === 'build') {
    bottom = low + 1;
    top = high + 1 + buildHeight;
  } else if (tool === 'pile' || tool === 'unzone') {
    bottom = a.y + 1;
    top = a.y + 1.1;
  } else {
    // tall enough to take in what is being marked: trees, bushes or blocks
    bottom = low;
    top = high + (tool === 'fell' ? 5 : tool === 'forage' ? 2 : 1);
  }
  const boxLow = [rect.x0 - 0.03, bottom - 0.03, rect.z0 - 0.03];
  const boxHigh = [rect.x1 + 1.03, top + 0.03, rect.z1 + 1.03];
  boxLines(prevV, boxLow, boxHigh);
  boxFill(prevF, boxLow, boxHigh);
  renderCard(`${rect.x1 - rect.x0 + 1} × ${rect.z1 - rect.z0 + 1} · lift your finger to ${TOOLINFO[tool].verb}`);
}

/** Clears every job: dig and build marks, felling and foraging marks, and move orders; stops everyone's work. */
function stopAll() {
  for (const cell of [...W.desSet]) setDes(W, cell, false);
  W.build.clear();
  W.owner.clear();
  for (const tree of W.trees) {
    if (tree.state) continue; // a tree already falling keeps falling
    tree.mark = false;
    tree.claim = null;
  }
  for (const bush of W.bushes) {
    bush.mark = false;
    bush.claim = null;
  }
  W.bushDirty = true;
  for (const person of cits) {
    person.moves = [];
    if (person.mode !== 'idle') abort(person);
  }
  rebuildMarks();
  say('All jobs cleared');
  renderCard();
}

export { TOOLINFO, setTool, rectOf, colTop, stairPlan, applyRegion, preview, stopAll };
