// The shaders only compile in a browser, so a typo there means a game that won't start. This catches the commonest
// kind without a GPU: every uniform a shader stage uses must be declared in that same stage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = p => readFileSync(new URL(`../src/render/${p}`, import.meta.url), 'utf8');
// shader sources are the template literals named VS and FS (three.js adds the #version line when it compiles them)
const stages = text => [...text.matchAll(/const (VS|FS)\s*=\s*`([\s\S]*?)`;/g)].map(([, name, body]) => ({ name, body }));

for (const file of ['shaders.js', 'sky.js']) test(`${file}: every uniform used is declared in its own stage`, () => {
  const all = stages(src(file));
  assert.ok(all.length >= 2, 'found the vertex and fragment shaders');
  for (const { name, body } of all) {
    const declared = new Set();
    for (const [, list] of body.matchAll(/uniform\s+\w+\s+([^;]+);/g)) for (const v of list.split(',')) declared.add(v.trim().replace(/\[.*$/, ''));
    const used = new Set([...body.matchAll(/\b(u[A-Z]\w*)\b/g)].map(m => m[1]));
    for (const u of used) assert.ok(declared.has(u), `${file} ${name} uses ${u} without declaring it`);
  }
});
