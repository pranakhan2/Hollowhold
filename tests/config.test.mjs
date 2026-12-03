// Guards the hand-edited JSON in config/: mistakes there would otherwise only show up as a broken or frozen game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CFG } from '../src/config.js';
import { loadCore, makeWorld } from './core.mjs';

const C = loadCore();
const MODEL_COUNT = 10; // instanced models built in src/render/gl.js: 4 tree/log, 4 rock/ore, bricks, basket

test('blocks: drops name real items, chances and dig times are sane', () => {
  for (const [name, b] of Object.entries(CFG.blocks)) {
    assert.ok(name in C.BLOCK_ID, `${name} is a block`);
    assert.ok(b.digTime > 0, `${name} digTime`);
    if (b.drop) assert.ok(C.ITEMS[b.drop], `${name} drops "${b.drop}", which is not in items.json`);
    if (b.dropChance !== undefined) assert.ok(b.dropChance > 0 && b.dropChance <= 1, `${name} dropChance`);
  }
});

test('items: every item has a stockpile cap and a model', () => {
  for (const [id, it] of Object.entries(C.ITEMS)) {
    assert.ok(Number.isInteger(it.cap) && it.cap >= 1, `${id} cap`);
    assert.ok(Number.isInteger(it.m) && it.m >= 0 && it.m < MODEL_COUNT, `${id} model index`);
    assert.ok(it.name, `${id} name`);
  }
});

test('crew: enough distinct names, and every palette has colours', () => {
  const c = CFG.crew;
  assert.ok(c.size >= 1);
  assert.ok(new Set(c.names).size >= c.size, 'spawning picks distinct names, so it needs at least crew.size of them');
  for (const k of ['skins', 'hairColours', 'shirts', 'trousers']) {
    assert.ok(c[k].length > 0, k);
    for (const col of c[k]) assert.ok(col.length === 3 && col.every(v => v >= 0 && v <= 255), `${k} colour ${col}`);
  }
  for (const v of [...Object.values(c.work), ...Object.values(c.jobs), c.walkSpeed, c.swimSpeed, c.swimCost, c.swimSink, c.drawScale]) assert.ok(v > 0);
});

test('world defaults sit inside the World panel ranges', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const range = id => html.match(new RegExp(`id="${id}" min="(\\d+)" max="(\\d+)"`)).slice(1).map(Number);
  const d = CFG.world.defaults;
  assert.ok(CFG.world.sizes.includes(d.size), 'default size is one of the sizes');
  for (const [id, v] of [['mtn', d.mountains], ['sea', d.waterLevel], ['forest', d.forest], ['rivers', d.rivers]]) {
    const [lo, hi] = range(id);
    assert.ok(v >= lo && v <= hi, `${id} default ${v} outside ${lo}-${hi}`);
  }
});

test('sky: colours are 0 to 1, the sun is above the horizon, cloud cover is a fraction', () => {
  const s = CFG.view.sky;
  for (const k of ['sunColour', 'zenith', 'horizon']) assert.ok(s[k].length === 3 && s[k].every(x => x >= 0 && x <= 1), k);
  assert.ok(s.sunDirection.length === 3 && s.sunDirection[1] > 0, 'sun above the horizon');
  assert.ok(s.cloudCover >= 0 && s.cloudCover <= 1 && s.cloudSpeed >= 0);
  const l = CFG.view.skyLight;
  assert.ok(l.darkest > 0 && l.darkest <= 1 && l.openUpTo >= 0 && l.openUpTo < l.enclosedFrom && l.enclosedFrom <= 1, 'skyLight');
});

test('trees: exactly pine, oak and birch, in that order (the models are built per kind)', () => {
  assert.deepEqual(CFG.nature.trees.kinds.map(k => k.name), ['Pine', 'Oak', 'Birch']);
});

test('drop chances from config are what digging actually gives', () => {
  const { W } = makeWorld(C, 'abc');
  const N = W.N, K = (x, y, z) => x + N * (z + N * y);
  let stone = 0, ore = 0, dropped = { stone: 0, ore: 0 };
  for (let z = 2; z < N - 2 && stone < 400; z++) for (let x = 2; x < N - 2; x++) {
    const y = 10, b = W.vox[K(x, y, z)];
    if (b !== C.STONE && b !== C.COAL && b !== C.IRON && b !== C.GOLD) continue;
    const before = W.items.length; C.dig(W, x, y, z);
    if (b === C.STONE) { stone++; dropped.stone += W.items.length - before; } else { ore++; dropped.ore += W.items.length - before; }
  }
  assert.ok(stone >= 200 && ore >= 1, `enough samples (${stone} stone, ${ore} ore)`);
  assert.equal(dropped.ore, ore, 'ore always drops');
  const rate = dropped.stone / stone, want = CFG.blocks.stone.dropChance;
  assert.ok(Math.abs(rate - want) < .1, `stone drop rate ${rate.toFixed(2)} vs ${want}`);
});
