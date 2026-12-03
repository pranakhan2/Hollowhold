// Sound: the parts that don't need a browser. The event names the crew emits must all have settings,
// tool strikes must fire once per swing, and distance and side must set volume and pan the right way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { CFG } from '../src/config.js';
import { struck } from '../src/sim/events.js';
import { placeSound } from '../src/audio/space.js';

test('every event the crew emits has sound settings, and every setting has an event', () => {
  const src = readFileSync(new URL('../src/sim/crew.js', import.meta.url), 'utf8');
  const emitted = new Set([...src.matchAll(/emit\('(\w+)'/g)].map(m => m[1]));
  assert.deepEqual([...emitted].sort(), Object.keys(CFG.audio.effects).sort());
  for (const [k, e] of Object.entries(CFG.audio.effects)) {
    assert.ok(e.volume > 0 && e.volume <= 1, `${k} volume`);
    assert.ok(e.cooldown >= 0 && Number.isInteger(e.maxVoices) && e.maxVoices >= 1, `${k} limits`);
  }
  for (const k of ['musicVolume', 'effectsVolume', 'ambienceVolume']) assert.ok(CFG.audio[k] >= 0 && CFG.audio[k] <= 100, k);
  if (CFG.audio.music) assert.ok(existsSync(new URL('../' + CFG.audio.music, import.meta.url)), `music file ${CFG.audio.music} exists`);
});

test('a tool strike sounds exactly once per 0.85 s swing, at any frame rate and game speed', () => {
  for (const dt of [1 / 120, 1 / 60, 1 / 30, .05]) {
    let act = 0, hits = 0;
    while (act < .85 * 4) { const a = act; act += dt; if (struck(a, act)) hits++; }
    assert.equal(hits, 4, `dt ${dt}`);
  }
});

test('sounds get quieter with distance and pan to the side they are on', () => {
  const eye = [0, 20, 0], right = [1, 0, 0], ref = CFG.audio.hearingDistance;
  const near = placeSound(eye, right, [0, 0, -10], ref), far = placeSound(eye, right, [0, 0, -150], ref);
  assert.ok(near.gain > far.gain && near.gain <= 1 && far.gain > 0);
  assert.ok(placeSound(eye, right, [12, 0, -20], ref).pan > .2, 'right of the camera pans right');
  assert.ok(placeSound(eye, right, [-12, 0, -20], ref).pan < -.2, 'left of the camera pans left');
  assert.ok(Math.abs(placeSound(eye, right, [0, 0, -20], ref).pan) < 1e-9, 'straight ahead is centred');
});
