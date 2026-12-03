// Save slots on the device in IndexedDB, which works the same in the browser, the installed app and app wrappers.
// "auto" is written every minute and whenever the page is hidden; slots 1 to 3 are the player's own.
import { cam } from '../render/camera.js';
import { pack, snapshot, unpack } from '../sim/save.js';
import { say } from '../ui/status.js';
import { W, cits, cut } from './state.js';
import { loadWorld } from './world.js';

const SLOTS = ['auto', '1', '2', '3'];
const AUTOSAVE_MS = 60000;

let databasePromise = null;
let saving = false;
let askedToPersist = false;

/** The database, opened (and created on first use) once. Two stores keyed by slot: the saves, and a small summary of each. */
function db() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open('hollowhold', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('saves');
      request.result.createObjectStore('info');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      databasePromise = null; // try again next time
      reject(request.error);
    };
  });
  return databasePromise;
}

/**
 * Runs `work(...objectStores)` on the named stores in one transaction. Resolves with the result of the request
 * `work` returns, once the transaction has committed.
 */
async function tx(storeNames, mode, work) {
  const database = await db();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeNames, mode);
    const request = work(...storeNames.map((name) => transaction.objectStore(name)));
    transaction.oncomplete = () => resolve(request && request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
}

/** Saves the colony to `slot`. Resolves with whether it worked; a save already running makes this one skip. */
async function saveTo(slot) {
  if (!W || saving) return false;
  saving = true;
  try {
    const when = Date.now();
    const meta = { ...W.meta, view: { cam: { ...cam }, cut }, when };
    const data = await pack(snapshot(W, cits, meta));
    const info = { when, size: W.N, seed: meta.seed, names: cits.map((person) => person.name) };
    await tx(['saves', 'info'], 'readwrite', (saves, infos) => {
      saves.put(data, slot);
      return infos.put(info, slot);
    });
    // ask the browser not to clear saves when space runs low (installed apps usually get this anyway)
    if (!askedToPersist) {
      askedToPersist = true;
      navigator.storage?.persist?.().catch(() => {});
    }
    return true;
  } catch (error) {
    console.error(error);
    say('Could not save: ' + error.message);
    return false;
  } finally {
    saving = false;
  }
}

/** Loads the colony in `slot`. Resolves with whether there was one and it loaded. */
async function loadFrom(slot) {
  try {
    const data = await tx(['saves'], 'readonly', (saves) => saves.get(slot));
    if (!data) return false;
    await loadWorld(await unpack(data));
    return true;
  } catch (error) {
    console.error(error);
    say('Could not load that save: ' + error.message);
    return false;
  }
}

/** The summary of each slot, in SLOTS order (undefined or null for an empty or unreadable slot). */
const slotInfo = () => Promise.all(SLOTS.map((slot) => tx(['info'], 'readonly', (infos) => infos.get(slot)).catch(() => null)));

function initSaves() {
  setInterval(() => {
    if (!document.hidden) saveTo('auto');
  }, AUTOSAVE_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) saveTo('auto');
  });
  addEventListener('pagehide', () => saveTo('auto'));
}

export { SLOTS, saveTo, loadFrom, slotInfo, initSaves };
