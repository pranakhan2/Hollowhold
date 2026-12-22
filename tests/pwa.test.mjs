// The installable-app files: everything they point at must exist, and the deploy must publish all of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = p => readFileSync(new URL(p, root));
const pngSize = p => { const b = read(p); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

test('manifest: valid, and every icon exists at its declared size', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  for (const k of ['name', 'short_name', 'start_url', 'display', 'icons']) assert.ok(m[k], k);
  assert.ok(m.icons.some(i => i.purpose === 'maskable'), 'has a maskable icon for Android');
  for (const i of m.icons) assert.equal(pngSize(i.src).join('x'), i.sizes, i.src);
});

test('page head and service worker only point at files that exist', () => {
  const html = read('index.html').toString();
  for (const [, href] of html.matchAll(/(?:href|src)="(?!https?:)([^"]+)"/g)) assert.ok(existsSync(new URL(href, root)), href);
  const core = read('sw.js').toString().match(/const CORE = (\[.*?\]);/)[1];
  for (const p of JSON.parse(core.replace(/'/g, '"'))) if (p !== './') assert.ok(existsSync(new URL(p, root)), `sw.js caches ${p}`);
});

test('the Pages deploy copies everything the game loads', () => {
  const step = read('.github/workflows/ci.yml').toString().match(/cp -R ([^&\n]+) _site\//)[1].split(/\s+/);
  for (const p of ['index.html', 'manifest.webmanifest', 'sw.js', 'icons', 'audio', 'src', 'config', 'vendor']) assert.ok(step.includes(p), `deploy copies ${p}`);
});
