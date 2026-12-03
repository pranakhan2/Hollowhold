// Browser smoke test: does the game actually start? Serves the repo on localhost, opens it in headless Chrome at
// phone size (390x844) with a fresh profile (so a new world is built), waits for the world, lets it run, and fails
// on any console error, uncaught exception or blank canvas. Saves a screenshot to test-results/smoke.png.
// Run: npm run smoke. Needs Chrome (set CHROME=/path/to/chrome if it isn't found). No dependencies: Node's own
// http server and WebSocket talk to Chrome over the DevTools protocol.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OUT = join(ROOT, 'test-results');
const LOAD_TIMEOUT = 60_000, RUN_SECONDS = 4;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.webmanifest': 'application/manifest+json' };

// a static file server for the repo, on a free localhost port
function serve() {
  const srv = createServer(async (req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
    const file = join(ROOT, path || 'index.html');
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    try { const body = await readFile(file); res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(body); }
    catch { res.writeHead(404).end(); }
  });
  return new Promise(ok => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

function findChrome() {
  const c = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser'].filter(Boolean);
  const hit = c.find(p => existsSync(p));
  if (!hit) throw new Error('Chrome not found; set CHROME=/path/to/chrome');
  return hit;
}

// starts headless Chrome with software WebGL (works without a GPU) and resolves with its DevTools WebSocket URL
async function launch(profile) {
  const chrome = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-first-run', '--no-default-browser-check',
    '--window-size=390,844',
    // GitHub's Ubuntu runners block Chrome's sandbox; it only ever opens our own localhost page, so CI goes without
    ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((ok, no) => {
    let buf = ''; const t = setTimeout(() => no(new Error('Chrome did not start')), 20_000);
    chrome.stderr.on('data', d => { buf += d; const m = buf.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); ok(m[1]); } });
    chrome.on('exit', code => no(new Error(`Chrome exited (${code})`)));
  });
  return { chrome, url };
}

// a minimal DevTools protocol client: send(method, params, session) resolves with the result; on(event, fn)
function cdp(url) {
  const ws = new WebSocket(url), wait = new Map(), subs = [];
  let id = 0;
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && wait.has(m.id)) { const { ok, no } = wait.get(m.id); wait.delete(m.id); m.error ? no(new Error(m.error.message)) : ok(m.result); }
    else if (m.method) for (const f of subs) f(m);
  };
  return new Promise((ok, no) => {
    ws.onerror = () => no(new Error('could not connect to Chrome'));
    ws.onopen = () => ok({
      send: (method, params = {}, sessionId) => new Promise((ok2, no2) => { const i = ++id; wait.set(i, { ok: ok2, no: no2 }); ws.send(JSON.stringify({ id: i, method, params, sessionId })); }),
      on: f => subs.push(f), close: () => ws.close(),
    });
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  const srv = await serve(), port = srv.address().port, profile = await mkdtemp(join(tmpdir(), 'hollowhold-smoke-'));
  const { chrome, url } = await launch(profile);
  const problems = [], log = [];
  try {
    const c = await cdp(url);
    const { targetId } = await c.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: s } = await c.send('Target.attachToTarget', { targetId, flatten: true });
    c.on(m => {
      if (m.sessionId !== s) return;
      if (m.method === 'Runtime.exceptionThrown') problems.push('Uncaught: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
      else if (m.method === 'Runtime.consoleAPICalled') {
        const text = m.params.args.map(a => a.value ?? a.description ?? '').join(' ');
        log.push(`${m.params.type}: ${text}`);
        if (m.params.type === 'error' || m.params.type === 'assert') problems.push('Console error: ' + text);
      } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
        // a failed request to another site (the web font, offline) is not the game's fault; our own files are
        const e = m.params.entry, own = !e.url || e.url.startsWith(`http://127.0.0.1:${port}/`);
        if (own) problems.push(`Browser error: ${e.text} ${e.url || ''}`); else log.push(`external: ${e.text} ${e.url}`);
      }
    });
    for (const d of ['Runtime.enable', 'Log.enable', 'Page.enable']) await c.send(d, {}, s);
    await c.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, s);
    const t0 = Date.now();
    await c.send('Page.navigate', { url: `http://127.0.0.1:${port}/` }, s);
    const ev = async expr => (await c.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true }, s)).result.value;

    // the world is ready when the game has one and the loading card is gone
    let ready = false;
    while (Date.now() - t0 < LOAD_TIMEOUT) {
      ready = await ev(`!!(window.__lab&&window.__lab.W)&&getComputedStyle(document.getElementById('busy')).display==='none'`).catch(() => false);
      if (ready || problems.length) break;
      await sleep(250);
    }
    if (!ready && !problems.length) problems.push(`The world did not finish loading in ${LOAD_TIMEOUT / 1000} s`);
    const loadMs = Date.now() - t0;
    if (ready) await sleep(RUN_SECONDS * 1000);

    // blank check: read the canvas right after the game draws a frame (later rAF callbacks run in the same frame)
    const colours = ready ? await ev(`new Promise(ok=>requestAnimationFrame(()=>{const cv=document.getElementById('c'),gl=cv.getContext('webgl2'),
      w=gl.drawingBufferWidth,h=gl.drawingBufferHeight,px=new Uint8Array(4),seen=new Set();
      for(let j=1;j<12;j++)for(let i=1;i<8;i++){gl.readPixels(Math.floor(w*i/8),Math.floor(h*j/12),1,1,gl.RGBA,gl.UNSIGNED_BYTE,px);seen.add(px.join())}
      ok(seen.size)}))`) : 0;
    if (ready && colours < 8) problems.push(`The canvas looks blank (${colours} distinct colours in 77 samples)`);
    const info = ready ? await ev(`(()=>{const W=__lab.W;return{size:W.N,trees:W.trees.length,people:__lab.cits.length}})()`) : null;

    const shot = await c.send('Page.captureScreenshot', { format: 'png' }, s);
    await mkdir(OUT, { recursive: true });
    await writeFile(join(OUT, 'smoke.png'), Buffer.from(shot.data, 'base64'));
    await c.send('Target.closeTarget', { targetId });
    c.close();

    if (info) console.log(`World ${info.size}, ${info.trees} trees, ${info.people} people; ready in ${(loadMs / 1000).toFixed(1)} s, ${colours} colours sampled`);
    console.log(`Screenshot: ${join(OUT, 'smoke.png')}`);
    if (problems.length) {
      console.error(`\nSmoke test FAILED:\n- ${problems.join('\n- ')}`);
      if (log.length) console.error(`\nConsole:\n${log.slice(-20).join('\n')}`);
      process.exitCode = 1;
    } else console.log('Smoke test passed: the game started with no errors.');
  } finally {
    // close everything that keeps Node running: Chrome and its pipe, and the server's keep-alive connections
    chrome.stderr.destroy(); chrome.kill(); srv.closeAllConnections(); srv.close();
    await sleep(300); await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(e => { console.error('Smoke test could not run:', e.message); process.exitCode = 1; }).finally(() => process.exit());
