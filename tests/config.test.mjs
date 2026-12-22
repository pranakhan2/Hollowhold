// Guards the hand-edited JSON in config/: mistakes there would otherwise only show up as a broken or frozen game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CFG } from '../src/config.js';
import { loadCore, makeWorld } from './core.mjs';

const C = loadCore();
const MODEL_COUNT = 10; // instanced models built in src/render/gl.js: 4 tree/log, 4 rock/ore, bricks, basket

test('world and view: terrain shape and smoothing settings are in range', () => {
  const { hills, plains, plateaus, rivers } = CFG.world.terrain;
  assert.ok(hills.height >= 0 && hills.frequency > 0, 'hills');
  assert.ok(Number.isInteger(hills.octaves) && hills.octaves >= 1 && hills.octaves <= 4, 'hills.octaves is 1 to 4');
  assert.ok(plains.reach >= 0, 'plains.reach');
  assert.ok(plateaus.step >= 1, 'plateaus.step');
  assert.ok(plateaus.rise > 0 && plateaus.rise <= 1, 'plateaus.rise is above 0, up to 1');
  assert.ok(plateaus.strength >= 0 && plateaus.strength <= 1, 'plateaus.strength is 0 to 1');
  assert.ok(rivers.valleyWidth >= rivers.channelWidth && rivers.channelWidth >= 1, 'the valley is wider than the channel');
  assert.ok(rivers.valleyStrength > 0 && rivers.plainHeight >= 0 && rivers.depth >= 0, 'rivers');
  const { strength } = CFG.view.smoothing;
  assert.ok(strength >= 0 && strength <= 1, 'smoothing.strength is 0 to 1');
});

test('blocks: drops name real items, chances and dig times are sane', () => {
  for (const [name, block] of Object.entries(CFG.blocks)) {
    assert.ok(name in C.BLOCK_ID, `${name} is a block`);
    assert.ok(block.digTime > 0, `${name} digTime`);
    if (block.drop) assert.ok(C.ITEMS[block.drop], `${name} drops "${block.drop}", which is not in items.json`);
    if (block.dropChance !== undefined) assert.ok(block.dropChance > 0 && block.dropChance <= 1, `${name} dropChance`);
  }
});

test('items: what an item builds is a real, solid block that gives the item back when dug', () => {
  const builders = Object.values(C.ITEMS).filter((item) => item.builds);
  assert.ok(builders.length >= 2, 'stone and logs can be built with');
  for (const item of builders) {
    const block = C.BLOCK_ID[item.builds];
    assert.ok(block !== undefined, `${item.id} builds "${item.builds}", which is not a block`);
    assert.ok(C.OP[block] && C.minable(block), `${item.builds} is solid and can be dug again`);
    assert.equal(CFG.blocks[item.builds].drop, item.id, `digging ${item.builds} gives ${item.id} back`);
    assert.equal(CFG.blocks[item.builds].dropChance ?? 1, 1, 'every time');
  }
});

test('items: every item has a stockpile cap and a model', () => {
  for (const [id, item] of Object.entries(C.ITEMS)) {
    assert.ok(Number.isInteger(item.cap) && item.cap >= 1, `${id} cap`);
    assert.ok(Number.isInteger(item.m) && item.m >= 0 && item.m < MODEL_COUNT, `${id} model index`);
    assert.ok(item.name, `${id} name`);
  }
});

test('crew: enough distinct names, and every palette has colours', () => {
  const crew = CFG.crew;
  assert.ok(crew.size >= 1);
  assert.ok(new Set(crew.names).size >= crew.size, 'spawning picks distinct names, so it needs at least crew.size of them');
  for (const palette of ['skins', 'hairColours', 'shirts', 'trousers']) {
    assert.ok(crew[palette].length > 0, palette);
    for (const colour of crew[palette]) {
      assert.ok(colour.length === 3 && colour.every((channel) => channel >= 0 && channel <= 255), `${palette} colour ${colour}`);
    }
  }
  const positiveSettings = [...Object.values(crew.work), ...Object.values(crew.jobs), crew.walkSpeed, crew.swimSpeed, crew.swimCost, crew.swimSink, crew.drawScale];
  for (const value of positiveSettings) assert.ok(value > 0);
});

test('world defaults sit inside the World panel ranges', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const sliderRange = (id) => html.match(new RegExp(`id="${id}" min="(\\d+)" max="(\\d+)"`)).slice(1).map(Number);
  const defaults = CFG.world.defaults;
  assert.ok(CFG.world.sizes.includes(defaults.size), 'default size is one of the sizes');
  const sliderDefaults = [['mtn', defaults.mountains], ['sea', defaults.waterLevel], ['forest', defaults.forest], ['rivers', defaults.rivers]];
  for (const [id, value] of sliderDefaults) {
    const [low, high] = sliderRange(id);
    assert.ok(value >= low && value <= high, `${id} default ${value} outside ${low}-${high}`);
  }
});

test('sky: colours are 0 to 1, the sun is above the horizon, cloud cover is a fraction', () => {
  const sky = CFG.view.sky;
  for (const name of ['sunColour', 'zenith', 'horizon']) {
    assert.ok(sky[name].length === 3 && sky[name].every((channel) => channel >= 0 && channel <= 1), name);
  }
  assert.ok(sky.sunDirection.length === 3 && sky.sunDirection[1] > 0, 'sun above the horizon');
  assert.ok(sky.cloudCover >= 0 && sky.cloudCover <= 1 && sky.cloudSpeed >= 0);
  for (const name of ['cloudDrop', 'sunDrop']) assert.ok(sky[name] >= 0 && sky[name] < 90, `${name} is an angle in degrees`);
  const light = CFG.view.skyLight;
  const darkestValid = light.darkest > 0 && light.darkest <= 1;
  const thresholdsValid = light.openUpTo >= 0 && light.openUpTo < light.enclosedFrom && light.enclosedFrom <= 1;
  assert.ok(darkestValid && thresholdsValid, 'skyLight');
});

test('trees: exactly pine, oak and birch, in that order (the models are built per kind)', () => {
  assert.deepEqual(CFG.nature.trees.kinds.map((kind) => kind.name), ['Pine', 'Oak', 'Birch']);
});

test('drop chances from config are what digging actually gives', () => {
  const { W } = makeWorld(C, 'abc');
  const N = W.N;
  // dig every stone and ore block along layer 10, counting what each kind drops
  const LAYER = 10;
  let stone = 0;
  let ore = 0;
  const dropped = { stone: 0, ore: 0 };
  for (let z = 2; z < N - 2 && stone < 400; z++) {
    for (let x = 2; x < N - 2; x++) {
      const block = W.vox[x + N * (z + N * LAYER)];
      if (block !== C.STONE && block !== C.COAL && block !== C.IRON && block !== C.GOLD) continue;
      const before = W.items.length;
      C.dig(W, x, LAYER, z);
      if (block === C.STONE) {
        stone++;
        dropped.stone += W.items.length - before;
      } else {
        ore++;
        dropped.ore += W.items.length - before;
      }
    }
  }
  assert.ok(stone >= 200 && ore >= 1, `enough samples (${stone} stone, ${ore} ore)`);
  assert.equal(dropped.ore, ore, 'ore always drops');
  const rate = dropped.stone / stone;
  const expected = CFG.blocks.stone.dropChance;
  assert.ok(Math.abs(rate - expected) < 0.1, `stone drop rate ${rate.toFixed(2)} vs ${expected}`);
});
