// Building a world (new, or from a save) and moving the cut level.
import { cam, resetCam } from '../render/camera.js';
import { dirtyAll, faces, flushDirty, initChunks } from '../render/chunks.js';
import { rebuildBushes, rebuildMarks, rebuildSlots } from '../render/overlays.js';
import { initWorldState } from '../sim/jobs.js';
import { label } from '../sim/path.js';
import { restore } from '../sim/save.js';
import { renderCard } from '../ui/card.js';
import { $ } from '../ui/dom.js';
import { setFollow, status } from '../ui/status.js';
import { clamp } from '../util/math.js';
import { H } from '../world/blocks.js';
import { computeShade, generate } from '../world/gen.js';
import { spawnCrew } from './crew.js';
import { W, cut, sel, set } from './state.js';

const SLIDERS = ['mtn', 'sea', 'forest', 'rivers'];
// The loading card needs a moment to show before the heavy work blocks the page.
const SHOW_BUSY_MS = 30;

/** The World sheet's sliders as generation settings (see world/gen.js). */
const params = () => ({ mtn: $('mtn').value / 100, sea: +$('sea').value, forest: $('forest').value / 100, rivers: $('rivers').value / 100 });

function busy(text) {
  const card = $('busy');
  card.textContent = text;
  card.style.display = 'block';
}

/** Makes a new world from the seed and sliders in the World sheet. `reset` also puts the camera back. */
function build(reset) {
  busy('Surveying the valley…');
  setTimeout(() => {
    const size = +$('size').value;
    const startTime = performance.now();
    const seed = $('seed').value.trim() || '0';
    const world = generate(seed, size, params());
    initWorldState(world);
    computeShade(world);
    label(world);
    world.meta = { seed, size, sliders: Object.fromEntries(SLIDERS.map((id) => [id, +$(id).value])) };
    begin(world, null, reset ? 'reset' : null, startTime);
  }, SHOW_BUSY_MS);
}

/**
 * Loads a saved world (sim/save.js data, already unpacked); the World sheet then shows the seed and sliders it was
 * made with. Errors reject the promise (rather than being thrown inside the timer), so a bad save falls back to a
 * new world instead of hanging.
 */
function loadWorld(save) {
  busy('Loading your colony…');
  return new Promise((resolve, reject) =>
    setTimeout(() => {
      try {
        const startTime = performance.now();
        const { W: world, people } = restore(save);
        const meta = (world.meta = save.meta || {});
        if (meta.seed) $('seed').value = meta.seed;
        if (meta.size) $('size').value = meta.size;
        for (const id of SLIDERS) {
          if (!meta.sliders || meta.sliders[id] === undefined) continue;
          $(id).value = meta.sliders[id];
          $('v-' + id).textContent = meta.sliders[id];
        }
        begin(world, people, meta.view || 'reset', startTime);
        resolve();
      } catch (error) {
        $('busy').style.display = 'none';
        reject(error);
      }
    }, SHOW_BUSY_MS),
  );
}

/**
 * Makes `world` the current world, with `people` (null for a new crew). `view` is 'reset' for the default camera,
 * a saved { cam, cut }, or null to keep the camera where it is.
 */
function begin(world, people, view, startTime) {
  set.W(world);
  const cutSlider = $('cut');
  cutSlider.max = W.maxY;
  set.cut(view && view.cut ? clamp(view.cut, 1, W.maxY) : W.maxY);
  cutSlider.value = cut;
  cutLabel();
  set.sel(null);
  set.drag(null);
  set.follow(null);
  spawnCrew(people);
  initChunks();
  flushDirty();
  rebuildMarks();
  rebuildSlots();
  rebuildBushes();
  if (view === 'reset') resetCam();
  else if (view && view.cam) Object.assign(cam, view.cam);
  const milliseconds = Math.round(performance.now() - startTime);
  $('stats').textContent = `${W.N}×${W.N}×${H} · ${W.trees.length.toLocaleString()} trees · ${faces.toLocaleString()} faces · ${milliseconds} ms`;
  $('busy').style.display = 'none';
  setFollow(null);
  renderCard();
  status();
}

/** Shows the cut level beside its slider: "All", or the level and how high it is above the water. */
function cutLabel() {
  let text;
  if (W && cut >= W.maxY) text = 'All';
  else {
    const aboveWater = W ? cut - W.sea : 0;
    text = `Level ${cut}` + (W ? ` (${aboveWater >= 0 ? '+' : ''}${aboveWater} vs water)` : '');
  }
  $('v-cut').textContent = text;
}

/** Moves the cut level: everything above it is hidden (terrain is ghosted) so you can see and work inside. */
function setCut(level) {
  if (!W) return;
  level = clamp(level | 0, 1, W.maxY);
  if (level === cut) return;
  set.cut(level);
  $('cut').value = level;
  cutLabel();
  if (sel && sel.type === 'block' && sel.y > cut) {
    set.sel(null);
    renderCard();
  }
  dirtyAll();
  rebuildMarks();
  rebuildSlots();
  rebuildBushes();
}

export { params, build, loadWorld, cutLabel, setCut };
