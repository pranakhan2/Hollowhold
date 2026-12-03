// Wiring for the dock, the sheets' buttons and sliders, and the Debug sheet.
import { CFG } from '../config.js';
import { W, cits, cut, set, tool } from '../game/state.js';
import { build, setCut } from '../game/world.js';
import { resetCam } from '../render/camera.js';
import { canSwim, setSwim } from '../sim/path.js';
import { renderCard } from './card.js';
import { $ } from './dom.js';
import { SHEETS, closeSheets, toggleSheet } from './sheets.js';
import { setFollow, status } from './status.js';
import { setTool, stopAll } from './tools.js';

const randSeed = () => String(Math.floor(Math.random() * 1e9));

function initControls() {
  initWorldSheet();
  $('cut').addEventListener('input', (event) => setCut(+event.target.value));
  $('cut-dn').addEventListener('click', () => setCut(cut - 1));
  $('cut-up').addEventListener('click', () => setCut(cut + 1));
  $('reset').addEventListener('click', () => {
    setFollow(null);
    resetCam();
  });
  $('stop').addEventListener('click', () => W && stopAll());
  document.querySelectorAll('[data-tool]').forEach((button) =>
    button.addEventListener('click', () => setTool(tool === button.dataset.tool ? 'inspect' : button.dataset.tool)),
  );
  initChoiceButtons('[data-depth]', (button) => set.depth(+button.dataset.depth));
  initChoiceButtons('[data-build-type]', (button) => set.buildType(button.dataset.buildType));
  initChoiceButtons('[data-build-height]', (button) => set.buildHeight(+button.dataset.buildHeight));
  initChoiceButtons('[data-build-shape]', (button) => set.buildShape(button.dataset.buildShape));
  initChoiceButtons('[data-speed]', (button) => {
    set.speed(+button.dataset.speed);
    status();
  });
  for (const name of SHEETS) {
    $('d-' + name).addEventListener('click', () => toggleSheet(name));
    $('s-' + name).querySelector('.x').addEventListener('click', closeSheets);
  }
  $('pill').addEventListener('click', () => toggleSheet('people'));
  initDebugSheet();
}

/** World sheet: size, the terrain sliders (each change rebuilds the world on the same seed) and the seed. */
function initWorldSheet() {
  const defaults = CFG.world.defaults;
  const sizeSelect = $('size');
  for (const size of CFG.world.sizes) {
    const option = document.createElement('option');
    option.textContent = size;
    option.selected = size === defaults.size;
    sizeSelect.append(option);
  }
  $('mtn').value = defaults.mountains;
  $('sea').value = defaults.waterLevel;
  $('forest').value = defaults.forest;
  $('rivers').value = defaults.rivers;
  for (const id of ['mtn', 'sea', 'forest', 'rivers']) {
    const slider = $(id);
    const showValue = () => {
      $('v-' + id).textContent = slider.value;
    };
    showValue();
    slider.addEventListener('input', showValue);
    slider.addEventListener('change', () => build(false));
  }
  sizeSelect.addEventListener('change', () => build(true));
  $('rand').addEventListener('click', () => {
    $('seed').value = randSeed();
    build(true);
  });
  $('go').addEventListener('click', () => build(true));
  $('seed').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') build(true);
  });
}

/** A group of buttons where one is chosen at a time (marked 'on'). */
function initChoiceButtons(selector, onChoose) {
  const buttons = document.querySelectorAll(selector);
  buttons.forEach((button) =>
    button.addEventListener('click', () => {
      onChoose(button);
      buttons.forEach((other) => other.classList.toggle('on', other === button));
    }),
  );
}

// Debug sheet: only with ?debug in the address. Its settings are kept across reloads but only apply in debug mode,
// so a normal launch always plays with the defaults.
const DEBUG_STORAGE_KEY = 'hollowhold-debug';

function initDebugSheet() {
  let settings = {};
  try {
    settings = JSON.parse(localStorage.getItem(DEBUG_STORAGE_KEY) || '{}');
  } catch {
    // storage unavailable or corrupt: start from the defaults
  }
  if (new URLSearchParams(location.search).has('debug')) {
    $('d-debug').hidden = false;
    $('dock').classList.add('dbg');
    if (settings.swim === false) setSwim(false);
  }
  $('dbg-swim').checked = canSwim();
  $('dbg-swim').addEventListener('change', (event) => {
    setSwim(event.target.checked);
    settings.swim = event.target.checked;
    try {
      localStorage.setItem(DEBUG_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // not saved; it still applies until reload
    }
    for (const person of cits) person.scan = person.miss = 0;
    renderCard();
    status();
  });
}

export { randSeed, initControls };
