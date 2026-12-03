// The status pill, the job and stock summaries in the Jobs and Zones sheets, and the people list.
import { W, cits, follow, msg, msgT, set, speed } from '../game/state.js';
import { cam } from '../render/camera.js';
import { DECORATIONS } from '../sim/build.js';
import { BUILDS, CAP, CATS, ITEMS, freeSlots } from '../sim/items.js';
import { isBad } from '../sim/jobs.js';
import { NAMES } from '../world/blocks.js';
import { $ } from './dom.js';

const MESSAGE_SECONDS = 3.5;
// Counting blocks kept as steps checks each mark's safety, so it is skipped for huge digs.
const MAX_MARKS_TO_CHECK = 3000;
// Following someone zooms in this close, if the camera was further out than FOLLOW_ZOOM_FROM.
const FOLLOW_ZOOM = 36;
const FOLLOW_ZOOM_FROM = 60;

/** Shows a short message in the status pill for a few seconds. */
function say(message) {
  set.msg(message);
  set.msgT(MESSAGE_SECONDS);
  status();
}

const itemName = (type) => ITEMS[type].name.toLowerCase();
/** "s" when `count` isn't 1. */
const plural = (count, many = 's', one = '') => (count === 1 ? one : many);

/** What a person is doing, in a few words: "Digging stone 40%", "Hauling logs", "Idle"... */
function activity(person) {
  const job = person.job;
  const working = person.mode === 'work';
  let text = 'Idle';
  if (job) {
    if (job.type === 'mine') {
      text = working ? `Digging ${NAMES[W.vox[job.i]].toLowerCase()} ${Math.min(99, Math.round((person.act / person.dur) * 100))}%` : 'Heading to a dig';
    } else if (job.type === 'fell') text = working ? 'Chopping a tree' : 'Walking to a tree';
    else if (job.type === 'forage') text = working ? 'Picking berries' : 'Heading to a berry bush';
    else if (job.type === 'pick') text = `Fetching ${itemName(job.it.type)}` + (job.forBuild ? ' to build with' : '');
    else if (job.type === 'build' && DECORATIONS[job.m.type]) {
      const fitting = NAMES[DECORATIONS[job.m.type]].toLowerCase();
      text = working ? `Fitting a ${fitting}` : `Going to fit a ${fitting}`;
    } else if (job.type === 'build' && person.carry) {
      text = working ? `Building ${NAMES[BUILDS[person.carry.type]].toLowerCase()}` : `Carrying ${itemName(person.carry.type)} to build`;
    }
    else if (job.type === 'drop') text = `Hauling ${itemName(person.carry.type)}`;
    else if (job.type === 'move') text = 'Walking';
    else if (job.type === 'wander') text = 'Wandering';
    else if (job.type === 'aside') text = 'Stepping aside';
  }
  if (person.sink > 0.5 && person.mode === 'walk') {
    const justMoving = !job || job.type === 'move' || job.type === 'wander';
    text = justMoving ? 'Swimming' : text + ', swimming';
  }
  return text;
}

/** The stock, grouped by catalogue branch, one line per branch: "Food › Plant food › Fruit: 4 berries (1 loose)". */
function stockText() {
  // branch name -> { item type -> { s: stockpiled count, l: loose count } }
  const byBranch = new Map();
  for (const item of W.items) {
    const branch = ITEMS[item.type].path
      .slice(0, -1)
      .map((category) => CATS[category].name)
      .join(' › ');
    if (!byBranch.has(branch)) byBranch.set(branch, {});
    const counts = byBranch.get(branch);
    if (!counts[item.type]) counts[item.type] = { s: 0, l: 0 };
    counts[item.type][item.pile ? 's' : 'l']++;
  }
  if (!byBranch.size) return 'Nothing gathered yet.';
  const lines = [];
  for (const [branch, counts] of byBranch) {
    const parts = Object.entries(counts).map(([type, count]) => `${count.s + count.l} ${itemName(type)}` + (count.l ? ` (${count.l} loose)` : ''));
    lines.push(branch + ': ' + parts.join(', '));
  }
  return lines.join('\n');
}

/** Refreshes the status pill, the Jobs and Zones summaries, and the people list. */
function status() {
  if (!W || !cits.length) return;
  const busy = cits.filter((person) => person.job && person.job.type !== 'wander' && person.job.type !== 'aside').length;
  $('p-name').textContent = follow ? follow.name : `${cits.length} citizens`;
  $('p-act').textContent = (msgT > 0 ? msg + ' · ' : '') + (speed === 0 ? 'Paused · ' : '') + (follow ? activity(follow) : `${busy} working, ${cits.length - busy} idle`);
  updateJobSummary();
  $('z-stock').textContent = stockpileSummary() + '\n' + stockText();
  updatePeopleRows();
}

/** ", waiting for stone" when marked cells (not doors or windows, which need nothing) wait for material that isn't anywhere (dig or fell to get more). */
function materialShortage() {
  const needed = new Set([...W.build.values()].map((mark) => mark.type).filter((type) => !DECORATIONS[type]));
  const carried = new Set(cits.map((person) => person.carry).filter(Boolean));
  for (const item of W.items) if (!carried.has(item)) needed.delete(item.type);
  for (const item of carried) needed.delete(item.type);
  return needed.size ? `, waiting for ${[...needed].map(itemName).join(' and ')}` : '';
}

function updateJobSummary() {
  const blocks = W.desSet.size;
  const trees = W.trees.filter((tree) => tree.mark && !tree.gone).length;
  const markedBushes = W.bushes.filter((bush) => bush.mark && !bush.gone);
  const ripe = markedBushes.filter((bush) => bush.ripe).length;
  const bushes = markedBushes.length;
  const toBuild = W.build.size;
  const queued = [];
  if (blocks) queued.push(`${blocks} block${plural(blocks)} to dig`);
  if (toBuild) queued.push(`${toBuild} to build` + materialShortage());
  if (trees) queued.push(`${trees} tree${plural(trees)} to fell`);
  if (bushes) queued.push(`${bushes} bush${plural(bushes, 'es')} in forage areas (${ripe} ripe)`);
  $('j-queue').textContent = queued.length ? queued.join(' · ') : 'No jobs queued.';

  const stairs = W.stairs || 0;
  const keptAsSteps = blocks && blocks < MAX_MARKS_TO_CHECK ? [...W.desSet].filter((cell) => isBad(W, cell)).length : 0;
  const stairsNote = stairs && blocks ? `Deep digs keep a staircase of up to ${stairs} steps along one edge so people can climb out. ` : '';
  const keptNote = keptAsSteps
    ? `${keptAsSteps} marked block${plural(keptAsSteps, 's are', ' is')} being kept as a step because digging ${plural(keptAsSteps, 'them', 'it')} would cut someone or something off. Tap one and choose Dig anyway if you're sure.`
    : '';
  $('j-stairs').hidden = !keptAsSteps && !(stairs && blocks);
  $('j-stairs').textContent = stairsNote + keptNote;
}

function stockpileSummary() {
  if (!W.slots.size) return 'No stockpiles yet.';
  const capacities = Object.entries(CAP)
    .map(([type, cap]) => `${cap} ${itemName(type)}`)
    .join(', ');
  return `${W.slots.size} tiles, ${freeSlots(W)} empty. Each tile holds one kind of item: ${capacities}.`;
}

function updatePeopleRows() {
  for (const person of cits) {
    const row = person.row;
    if (!row) continue;
    const carrying = person.carry && person.job?.type !== 'drop' ? ` · carrying ${itemName(person.carry.type)}` : '';
    row.querySelector('span').textContent = activity(person) + carrying;
    const button = row.querySelector('button');
    button.textContent = follow === person ? 'Following' : 'Follow';
    button.classList.toggle('on', follow === person);
  }
}

/** Builds the People sheet's list: a colour dot, the name and activity, and a Follow button for each person. */
function buildPeople() {
  const list = $('p-list');
  list.replaceChildren();
  for (const person of cits) {
    const row = document.createElement('div');
    row.className = 'person';
    const dot = document.createElement('i');
    dot.style.background = `rgb(${person.look.shirt})`;
    dot.style.borderColor = `rgb(${person.look.hair})`;
    const text = document.createElement('div');
    const name = document.createElement('b');
    const activityText = document.createElement('span');
    name.textContent = person.name;
    text.append(name, activityText);
    const followButton = document.createElement('button');
    followButton.textContent = 'Follow';
    followButton.onclick = () => {
      setFollow(follow === person ? null : person);
      status();
    };
    row.append(dot, text, followButton);
    list.append(row);
    person.row = row;
  }
}

/** Makes the camera follow `person` (or nobody, with null), zooming in if it is far out. */
function setFollow(person) {
  set.follow(person || null);
  $('pill').classList.toggle('following', !!follow);
  if (follow && cam.dist > FOLLOW_ZOOM_FROM) cam.dist = FOLLOW_ZOOM;
  status();
}

export { say, activity, stockText, status, buildPeople, setFollow };
