// Starts the game once main.js has confirmed WebGL2 is available.
import { initAudio } from './audio/audio.js';
import { initSaves, loadFrom, saveTo } from './game/saves.js';
import { initSaveList } from './ui/saves.js';
import { K, W, cits, set } from './game/state.js';
import { build } from './game/world.js';
import { cam, camD, camHit } from './render/camera.js';
import { frame } from './render/frame.js';
import { renderer } from './render/scene.js';
import { addItem } from './sim/items.js';
import { renderCard } from './ui/card.js';
import { initControls, randSeed } from './ui/controls.js';
import { $ } from './ui/dom.js';
import { initInput } from './ui/input.js';
import { closeSheets, toggleSheet } from './ui/sheets.js';
import { setFollow } from './ui/status.js';
import { applyRegion, setTool, stopAll } from './ui/tools.js';

initInput();
initControls();
initAudio();
closeSheets();
renderCard();

// Debug and test hook, used by browser tests and handy in the console. Getters, so it always shows the current world.
window.__lab = {
  saveTo,
  loadFrom,
  get camD() {
    return camD;
  },
  camHit,
  addItem: (type, x, y, z) => addItem(W, type, x, y, z),
  set speed(value) {
    set.speed(value);
  },
  get W() {
    return W;
  },
  get cits() {
    return cits;
  },
  cam,
  // three.js's own counts: draw calls and triangles last frame, geometries and textures alive
  get renderInfo() {
    return renderer.info;
  },
  setFollow,
  setTool,
  applyRegion,
  stopAll,
  toggleSheet,
  K: (x, y, z) => K(x, y, z),
  set depth(value) {
    set.depth(value);
  },
  set buildType(value) {
    set.buildType(value);
  },
  set buildHeight(value) {
    set.buildHeight(value);
  },
  set buildShape(value) {
    set.buildShape(value);
  },
};

// Carry on with the autosaved colony if there is one, otherwise start a new world.
$('seed').value = randSeed();
loadFrom('auto').then((loaded) => {
  if (!loaded) build(true);
});
initSaves();
initSaveList();
requestAnimationFrame(frame);
