// Items and stockpile tiles.
//
// An item is { type, x, y, z, rot, pile, res, skip }: where it lies, its turn for drawing, whether it sits in a
// stockpile (pile), whether someone is on the way to pick it up (res), and until when haulers skip it (skip, a
// time in ms, set when it was dropped for lack of stockpile room).
//
// A stockpile tile ("slot") is { items, res, rtype }: the items stacked on it, how many haulers are on the way
// (res), and the item type they are bringing (rtype), which reserves an empty tile for that type.
import { CFG } from '../config.js';
import { BLOCK_ID } from '../world/blocks.js';
import { settle } from './path.js';

// The item catalogue (config/items.json) is a tree: categories hold shared properties, and every item inherits
// the properties of the categories above it.

/** ITEMS[id] = the item's properties, plus `id` and `path` (the categories it belongs to, then itself). */
const ITEMS = {};
/** CATS[id] = { name, path } for every category. */
const CATS = {};

(function flatten(node, path, inherited) {
  for (const [id, definition] of Object.entries(node.kids)) {
    const { kids, ...own } = definition;
    const properties = { ...inherited, ...own };
    if (kids) {
      CATS[id] = { name: definition.name, path: [...path, id] };
      flatten(definition, [...path, id], properties);
    } else {
      ITEMS[id] = { ...properties, id, path: [...path, id] };
    }
  }
})(CFG.items, [], {});

/** Whether item type `type` belongs to category `category` (at any level), such as isA('berries', 'food'). */
const isA = (type, category) => ITEMS[type].path.includes(category);

/** BUILDS[type] = the block id an item of `type` becomes when the crew builds with it, for stone and logs. */
const BUILDS = Object.fromEntries(Object.entries(ITEMS).filter(([, item]) => item.builds).map(([type, item]) => [type, BLOCK_ID[item.builds]]));

/** CAP[type] = how many of an item fit on one stockpile tile (logs 3, berries 4, stone and ore 5). */
const CAP = Object.fromEntries(Object.entries(ITEMS).map(([type, item]) => [type, item.cap || 5]));

/** A new, empty stockpile tile. */
const newSlot = () => ({ items: [], res: 0, rtype: null });

/** The item type a tile holds or is reserved for, or null if it is free. */
const slotType = (slot) => (slot.items.length ? slot.items[0].type : slot.rtype);

/** Whether a tile can take one more item of `type`: it holds that type (or nothing) and has room left. */
function accepts(slot, type) {
  const held = slotType(slot);
  return (!held || held === type) && slot.items.length + slot.res < CAP[type];
}

/** A hauler is on the way to the tile with an item of `type`. */
function reserveSlot(slot, type) {
  slot.res++;
  slot.rtype = type;
}

/** A hauler arrived or gave up; an empty tile with nobody on the way is free for any type again. */
function releaseSlot(slot) {
  slot.res = Math.max(0, slot.res - 1);
  if (!slot.res && !slot.items.length) slot.rtype = null;
}

/** Puts an item down where it is: onto the stockpile tile there if it fits, otherwise loose on the ground. */
function placeAt(W, item) {
  const cell = item.x + W.N * (item.z + W.N * item.y);
  const slot = W.slots.get(cell);
  item.pile = false;
  if (slot && accepts(slot, item.type)) {
    slot.items.push(item);
    item.pile = true;
    return;
  }
  let loose = W.itemAt.get(cell);
  if (!loose) W.itemAt.set(cell, (loose = []));
  loose.push(item);
}

/** Takes an item off the ground or off its stockpile tile (it is being picked up). */
function unplace(W, item) {
  const cell = item.x + W.N * (item.z + W.N * item.y);
  if (item.pile) {
    const slot = W.slots.get(cell);
    if (slot) {
      const index = slot.items.indexOf(item);
      if (index >= 0) slot.items.splice(index, 1);
    }
    item.pile = false;
    return;
  }
  const loose = W.itemAt.get(cell);
  if (!loose) return;
  const index = loose.indexOf(item);
  if (index >= 0) loose.splice(index, 1);
  if (!loose.length) W.itemAt.delete(cell);
}

/** Creates an item of `type` at (x, y, z); it drops to the first solid ground below. */
function addItem(W, type, x, y, z) {
  const item = { type, x, y: settle(W, x, y, z), z, rot: Math.random() * 6.2832, pile: false, res: false, skip: 0 };
  W.items.push(item);
  placeAt(W, item);
  return item;
}

/**
 * The item types that still have room somewhere in the stockpiles, as a Set. Returns null when there is an
 * empty tile, because that takes anything.
 */
function roomFor(W) {
  const types = new Set();
  for (const slot of W.slots.values()) {
    const type = slotType(slot);
    if (!type) return null;
    if (slot.items.length + slot.res < CAP[type]) types.add(type);
  }
  return types;
}

/** How many stockpile tiles are empty and not reserved. */
function freeSlots(W) {
  let count = 0;
  for (const slot of W.slots.values()) if (!slot.items.length && !slot.res) count++;
  return count;
}

export { ITEMS, CATS, isA, BUILDS, CAP, newSlot, slotType, accepts, reserveSlot, releaseSlot, placeAt, unplace, addItem, roomFor, freeSlots };
