// The Saves list in the World sheet: Autosave plus three slots, each with Save and Load.
import { SLOTS, loadFrom, saveTo, slotInfo } from '../game/saves.js';
import { $ } from './dom.js';
import { closeSheets } from './sheets.js';
import { say } from './status.js';

const SLOT_NAMES = { auto: 'Autosave', 1: 'Slot 1', 2: 'Slot 2', 3: 'Slot 3' };
// Overwriting a slot takes a second tap within this time.
const CONFIRM_MS = 3000;

const formatTime = (time) => new Date(time).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

async function renderSaves() {
  const infos = await slotInfo();
  const list = $('saves');
  list.replaceChildren();
  SLOTS.forEach((slot, index) => list.append(slotRow(slot, infos[index])));
}

/** One row: the slot's name and what is in it, then its buttons. */
function slotRow(slot, info) {
  const row = document.createElement('div');
  row.className = 'slot';
  const text = document.createElement('div');
  const name = document.createElement('b');
  const detail = document.createElement('span');
  name.textContent = SLOT_NAMES[slot];
  detail.textContent = info ? `${formatTime(info.when)} · size ${info.size} · seed ${info.seed}` : 'Empty';
  text.append(name, detail);
  row.append(text);
  const addButton = (label, onClick) => {
    const button = document.createElement('button');
    button.textContent = label;
    button.onclick = onClick;
    row.append(button);
    return button;
  };

  // the autosave is written by the game, never by hand
  if (slot !== 'auto') {
    let armed = false;
    const saveButton = addButton('Save', async () => {
      if (info && !armed) {
        armed = true;
        saveButton.textContent = 'Overwrite?';
        saveButton.classList.add('pri');
        setTimeout(() => {
          armed = false;
          saveButton.textContent = 'Save';
          saveButton.classList.remove('pri');
        }, CONFIRM_MS);
        return;
      }
      if (await saveTo(slot)) {
        say(`Saved to ${SLOT_NAMES[slot]}`);
        renderSaves();
      }
    });
  }
  if (info) {
    addButton('Load', async () => {
      // loading another slot keeps the current colony in Autosave, so nothing is lost by accident
      if (slot !== 'auto') await saveTo('auto');
      closeSheets();
      if (await loadFrom(slot)) say(`Loaded ${SLOT_NAMES[slot]}`);
    });
  }
  return row;
}

/** Refreshes the list each time the World sheet opens. */
function initSaveList() {
  $('d-world').addEventListener('click', () => {
    if ($('s-world').classList.contains('open')) renderSaves();
  });
}

export { renderSaves, initSaveList };
