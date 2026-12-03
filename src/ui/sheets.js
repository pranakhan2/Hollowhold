// The sheets that slide up from the dock (World, Jobs, Zones, People, View, Debug); one is open at a time.
import { tool } from '../game/state.js';
import { $ } from './dom.js';
import { status } from './status.js';
import { setTool } from './tools.js';

const SHEETS = ['world', 'jobs', 'zones', 'people', 'view', 'debug'];
// These can stay open while a tool is in use; the others turn the tool off, because they cover the map.
const SHEETS_KEEPING_TOOL = ['view', 'people', 'debug'];
let openSheet = null;

function closeSheets() {
  for (const name of SHEETS) {
    const sheet = $('s-' + name);
    sheet.classList.remove('open');
    sheet.inert = true;
    $('d-' + name).setAttribute('aria-expanded', 'false');
  }
  openSheet = null;
}

/** Opens sheet `name`, or closes it if it is already open. */
function toggleSheet(name) {
  const wasOpen = openSheet;
  closeSheets();
  if (wasOpen === name) return;
  openSheet = name;
  const sheet = $('s-' + name);
  sheet.classList.add('open');
  sheet.inert = false;
  $('d-' + name).setAttribute('aria-expanded', 'true');
  if (!SHEETS_KEEPING_TOOL.includes(name) && tool !== 'inspect') setTool('inspect');
  status();
}

export { SHEETS, openSheet, closeSheets, toggleSheet };
