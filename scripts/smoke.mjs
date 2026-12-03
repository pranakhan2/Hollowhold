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
const LOAD_TIMEOUT = 60_000;
const RUN_SECONDS = 4;
const CONTENT_TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.webmanifest': 'application/manifest+json',
};
const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

/** A static file server for the repo, on a free localhost port. */
function serve() {
  const server = createServer(async (request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
    const file = join(ROOT, path || 'index.html');
    if (!file.startsWith(ROOT)) {
      response.writeHead(403).end();
      return;
    }
    try {
      const body = await readFile(file);
      response.writeHead(200, { 'content-type': CONTENT_TYPES[extname(file)] || 'application/octet-stream' }).end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function findChrome() {
  const found = [process.env.CHROME, ...CHROME_PATHS].filter(Boolean).find((path) => existsSync(path));
  if (!found) throw new Error('Chrome not found; set CHROME=/path/to/chrome');
  return found;
}

/** Starts headless Chrome with software WebGL (works without a GPU). Resolves with it and its DevTools WebSocket URL. */
async function launch(profile) {
  const chromeArguments = [
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=390,844',
    // GitHub's Ubuntu runners block Chrome's sandbox; it only ever opens our own localhost page, so CI goes without
    ...(process.env.CI ? ['--no-sandbox'] : []),
    'about:blank',
  ];
  const chrome = spawn(findChrome(), chromeArguments, { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('Chrome did not start')), 20_000);
    chrome.stderr.on('data', (data) => {
      output += data;
      const match = output.match(/DevTools listening on (ws:\/\/\S+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
    chrome.on('exit', (code) => reject(new Error(`Chrome exited (${code})`)));
  });
  return { chrome, url };
}

/** A minimal DevTools protocol client: send(method, params, session) resolves with the result; on(listener) gets events. */
function cdp(url) {
  const socket = new WebSocket(url);
  const pending = new Map(); // request id -> { resolve, reject }
  const listeners = [];
  let lastId = 0;
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    } else if (message.method) {
      for (const listener of listeners) listener(message);
    }
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++lastId;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  return new Promise((resolve, reject) => {
    socket.onerror = () => reject(new Error('could not connect to Chrome'));
    socket.onopen = () => resolve({ send, on: (listener) => listeners.push(listener), close: () => socket.close() });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Records the page's uncaught exceptions, console errors and failed requests to our own server in `problems`, and
 * other console output in `log`.
 */
function watchForProblems(client, session, port, problems, log) {
  client.on((message) => {
    if (message.sessionId !== session) return;
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      problems.push('Uncaught: ' + (details.exception?.description || details.text));
    } else if (message.method === 'Runtime.consoleAPICalled') {
      const text = message.params.args.map((argument) => argument.value ?? argument.description ?? '').join(' ');
      log.push(`${message.params.type}: ${text}`);
      if (message.params.type === 'error' || message.params.type === 'assert') problems.push('Console error: ' + text);
    } else if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      // a failed request to another site (the web font, offline) is not the game's fault; our own files are
      const entry = message.params.entry;
      const ours = !entry.url || entry.url.startsWith(`http://127.0.0.1:${port}/`);
      if (ours) problems.push(`Browser error: ${entry.text} ${entry.url || ''}`);
      else log.push(`external: ${entry.text} ${entry.url}`);
    }
  });
}

// Reads a grid of 77 pixels right after the game draws a frame (later rAF callbacks run in the same frame, before
// the buffer is cleared) and counts the distinct colours.
const COUNT_COLOURS = `new Promise((resolve) => requestAnimationFrame(() => {
  const gl = document.getElementById('c').getContext('webgl2');
  const width = gl.drawingBufferWidth;
  const height = gl.drawingBufferHeight;
  const pixel = new Uint8Array(4);
  const seen = new Set();
  for (let row = 1; row < 12; row++) {
    for (let column = 1; column < 8; column++) {
      gl.readPixels(Math.floor((width * column) / 8), Math.floor((height * row) / 12), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      seen.add(pixel.join());
    }
  }
  resolve(seen.size);
}))`;

async function main() {
  const server = await serve();
  const port = server.address().port;
  const profile = await mkdtemp(join(tmpdir(), 'hollowhold-smoke-'));
  const { chrome, url } = await launch(profile);
  const problems = [];
  const log = [];
  try {
    const client = await cdp(url);
    const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: session } = await client.send('Target.attachToTarget', { targetId, flatten: true });
    watchForProblems(client, session, port, problems, log);
    for (const domain of ['Runtime.enable', 'Log.enable', 'Page.enable']) await client.send(domain, {}, session);
    await client.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true }, session);

    const startTime = Date.now();
    await client.send('Page.navigate', { url: `http://127.0.0.1:${port}/` }, session);
    const evaluate = async (expression) =>
      (await client.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, session)).result.value;

    // the world is ready when the game has one and the loading card is gone
    let ready = false;
    while (Date.now() - startTime < LOAD_TIMEOUT) {
      ready = await evaluate(`!!(window.__lab&&window.__lab.W)&&getComputedStyle(document.getElementById('busy')).display==='none'`).catch(() => false);
      if (ready || problems.length) break;
      await sleep(250);
    }
    if (!ready && !problems.length) problems.push(`The world did not finish loading in ${LOAD_TIMEOUT / 1000} s`);
    const loadMs = Date.now() - startTime;
    if (ready) await sleep(RUN_SECONDS * 1000);

    const colours = ready ? await evaluate(COUNT_COLOURS) : 0;
    if (ready && colours < 8) problems.push(`The canvas looks blank (${colours} distinct colours in 77 samples)`);
    const info = ready ? await evaluate(`(()=>{const W=__lab.W;return{size:W.N,trees:W.trees.length,people:__lab.cits.length}})()`) : null;

    const screenshot = await client.send('Page.captureScreenshot', { format: 'png' }, session);
    await mkdir(OUT, { recursive: true });
    await writeFile(join(OUT, 'smoke.png'), Buffer.from(screenshot.data, 'base64'));
    await client.send('Target.closeTarget', { targetId });
    client.close();

    if (info) console.log(`World ${info.size}, ${info.trees} trees, ${info.people} people; ready in ${(loadMs / 1000).toFixed(1)} s, ${colours} colours sampled`);
    console.log(`Screenshot: ${join(OUT, 'smoke.png')}`);
    if (problems.length) {
      console.error(`\nSmoke test FAILED:\n- ${problems.join('\n- ')}`);
      if (log.length) console.error(`\nConsole:\n${log.slice(-20).join('\n')}`);
      process.exitCode = 1;
    } else {
      console.log('Smoke test passed: the game started with no errors.');
    }
  } finally {
    // close everything that keeps Node running: Chrome and its pipe, and the server's keep-alive connections
    chrome.stderr.destroy();
    chrome.kill();
    server.closeAllConnections();
    server.close();
    await sleep(300);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

main()
  .catch((error) => {
    console.error('Smoke test could not run:', error.message);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
