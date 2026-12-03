// The top card: a banner explaining the active tool, or else the inspector for whatever is selected (a person, bush,
// tree or block), with buttons for what can be done with it.
import { done } from '../game/crew.js';
import { K, W, cits, follow, sel, set, tool } from '../game/state.js';
import { lineV } from '../render/gl.js';
import { boxLines, rebuildMarks } from '../render/overlays.js';
import { treeBox } from '../render/pick.js';
import { CAP, ITEMS, slotType } from '../sim/items.js';
import { isBad, setDes } from '../sim/jobs.js';
import { walkable } from '../sim/path.js';
import { NAMES, WINDOW, minable } from '../world/blocks.js';
import { TK } from '../world/gen.js';
import { $ } from './dom.js';
import { activity, setFollow, status } from './status.js';
import { TOOLINFO, setTool } from './tools.js';

const CLOSE_ICON =
  '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
// When choosing who to send somewhere, someone busy counts as this many blocks further away.
const BUSY_PENALTY = 20;

const itemName = (type) => ITEMS[type].name.toLowerCase();

/** The person to send to (x, z): the nearest one, preferring people who are idle or wandering. */
function nearest(x, z) {
  let best = null;
  let bestDistance = 1e9;
  for (const person of cits) {
    const busy = person.job && person.job.type !== 'wander';
    const distance = Math.hypot(person.c[0] - x, person.c[2] - z) + (busy ? BUSY_PENALTY : 0);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = person;
    }
  }
  return best;
}

/** After a player order, everyone looks for work again straight away instead of waiting out their back-off. */
function rescanEveryone() {
  for (const person of cits) person.scan = person.miss = 0;
}

/** Redraws the card. `extraHint` replaces the tool banner's hint (used for messages while dragging). */
function renderCard(extraHint) {
  const card = $('card');
  card.replaceChildren();
  const head = document.createElement('div');
  head.className = 'chead';
  const text = document.createElement('div');
  const title = document.createElement('b');
  const detail = document.createElement('span');
  text.append(title, detail);
  const closeButton = document.createElement('button');
  closeButton.className = 'x';
  closeButton.setAttribute('aria-label', 'Close');
  closeButton.innerHTML = CLOSE_ICON;
  head.append(text, closeButton);
  card.append(head);

  // action buttons go in one row under the heading, made when the first is added
  let actionRow = null;
  function addAction(label, onClick, primary = true) {
    if (!actionRow) {
      actionRow = document.createElement('div');
      actionRow.className = 'acts';
      card.append(actionRow);
    }
    const button = document.createElement('button');
    if (primary) button.className = 'pri';
    button.textContent = label;
    button.onclick = onClick;
    actionRow.append(button);
  }

  if (tool !== 'inspect') {
    const info = TOOLINFO[tool];
    card.classList.add('banner');
    title.textContent = info.name;
    detail.textContent = extraHint || info.hint() + '. Two fingers move the camera.';
    closeButton.onclick = () => setTool('inspect');
    card.hidden = false;
    return;
  }

  card.classList.remove('banner');
  closeButton.onclick = () => {
    set.sel(null);
    renderCard();
  };
  if (!sel) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const view = { title, detail, addAction };
  if (sel.type === 'cit') showPerson(sel.c, view);
  else if (sel.type === 'bush') showBush(sel.b, view);
  else if (sel.type === 'tree') showTree(sel.t, view);
  else showBlock(sel, view);
}

function showPerson(person, { title, detail, addAction }) {
  title.textContent = person.name;
  detail.textContent = activity(person) + (person.carry ? ` · carrying ${itemName(person.carry.type)}` : '');
  lineV.n = 0; // no selection box: the follow ring marks people
  addAction(follow === person ? 'Stop following' : 'Follow', () => {
    setFollow(follow === person ? null : person);
    renderCard();
  });
}

function showBush(bush, { title, detail, addAction }) {
  title.textContent = 'Berry bush';
  const ripeness = bush.ripe ? 'Ripe, ready to pick' : `Regrowing, ripe in about ${Math.max(1, Math.ceil(bush.regrow - W.time))} s`;
  detail.textContent = ripeness + (bush.mark ? ' · in a forage area' : '') + ' · yields berries';
  boxLines(lineV, [bush.x, bush.y, bush.z], [bush.x + 1, bush.y + 0.86, bush.z + 1]);
  addAction(bush.mark ? 'Stop foraging' : 'Forage', () => {
    bush.mark = !bush.mark;
    if (!bush.mark) bush.claim = null;
    W.bushDirty = true;
    rescanEveryone();
    status();
    renderCard();
  });
}

function showTree(tree, { title, detail, addAction }) {
  title.textContent = TK[tree.kind].name + ' tree';
  detail.textContent = `x ${tree.x} · z ${tree.z} · yields logs`;
  const [low, high] = treeBox(tree);
  boxLines(lineV, low, high);
  addAction(tree.mark ? 'Cancel felling' : 'Fell tree', () => {
    tree.mark = !tree.mark;
    if (!tree.mark) tree.claim = null;
    rescanEveryone();
    status();
    renderCard();
  });
}

/**
 * A block: where it is, what lies on it, and Send, Dig anyway, Dig or Cancel dig, and for a window Open or Close
 * shutters buttons where they apply.
 */
function showBlock(block, { title, detail, addAction }) {
  const { x, y, z } = block;
  const aboveWater = y - W.sea;
  const above = K(x, y + 1, z); // the cell on top, where stockpiles and items are
  const slot = W.slots.get(above);
  const loose = W.itemAt.get(above);
  const cell = K(x, y, z);

  title.textContent = NAMES[block.b] + (W.des[cell] ? ' · marked to dig' : '');
  let text = `x ${x} · z ${z} · level ${y} (${aboveWater >= 0 ? '+' : ''}${aboveWater} vs water)`;
  if (slot) {
    const contents = slot.items.length ? `${slot.items.length} of ${CAP[slotType(slot)]} ${itemName(slotType(slot))} piles` : 'empty';
    text += ` · stockpile: ${contents}`;
  }
  if (loose) text += ` · ${loose.length} loose item${loose.length > 1 ? 's' : ''}`;
  detail.textContent = text;
  boxLines(lineV, [x - 0.02, y - 0.02, z - 0.02], [x + 1.02, y + 1.02, z + 1.02]);

  if (walkable(W, x, y + 1, z)) {
    const who = follow || nearest(x, z);
    if (who) {
      addAction(`Send ${who.name}`, () => {
        who.moves.push([x, y + 1, z]);
        if (who.job && who.job.type === 'wander') done(who);
        who.scan = 0;
        status();
      });
    }
  }
  const keptAsStep = W.des[cell] && isBad(W, cell) && !(W.force && W.force.has(cell));
  if (keptAsStep) {
    title.textContent = NAMES[block.b] + ' · kept as a step';
    addAction('Dig anyway', () => {
      if (!W.force) W.force = new Set();
      W.force.add(cell);
      W.bad.delete(cell);
      rescanEveryone();
      status();
      renderCard();
    });
  }
  if (block.b === WINDOW) {
    const closed = W.shut.has(cell);
    addAction(closed ? 'Open shutters' : 'Close shutters', () => {
      if (closed) W.shut.delete(cell);
      else W.shut.add(cell);
      renderCard();
    });
  }
  if (minable(block.b)) {
    const removeVerb = W.decor.has(cell) ? 'Take out' : 'Dig block';
    addAction(
      W.des[cell] ? 'Cancel dig' : removeVerb,
      () => {
        setDes(W, cell, !W.des[cell]);
        rescanEveryone();
        rebuildMarks();
        status();
        renderCard();
      },
      !W.des[cell],
    );
  }
}

export { nearest, renderCard };
