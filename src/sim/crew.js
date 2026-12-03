// The crew's behaviour: spawning, claiming jobs, walking and working. No DOM or WebGL, so the tests run this
// real loop.
//
// One crew belongs to one world. createCrew(W, hooks, people) returns its people and the functions that move them.
//   hooks (all optional): say(text) for messages to the player, dug([x, y, z], person) after a block is dug,
//     built([x, y, z], person) after a block is built, felled(tree) after a tree lands, rand() in place of
//     Math.random (tests pass a seeded one).
//   people: saved people to load instead of spawning new ones.
//
// A person ("citizen") is a plain object:
//   id, name, look        who they are and how they are drawn (look: skin, hair, shirt, pants, style)
//   parts                 their 3D model, filled in by the game shell
//   c                     the cell they stand in, [x, y, z]
//   px, py, pz, face      where they are drawn (between cells while walking) and which way they face
//   sink                  0 on land, 1 swimming, in between while stepping in or out of the water
//   mode                  'idle', 'walk' or 'work'
//   job                   what they are doing (see go), or null
//   path, pi, u           the cells they are walking, the next one's index, and progress toward it (0 to 1)
//   phase, act, dur       walk animation phase; seconds into the current work, and how long it takes
//   idle                  seconds idle (they wander after a while)
//   scan, miss            when (ms) they may look for work again, and how many searches in a row found nothing
//   wait                  seconds a digger has waited for someone to step off their block
//   carry                 the item they carry, or null
//   moves                 move orders from the player, [x, y, z] cells, oldest first
import { CFG } from '../config.js';
import { HAIRS } from '../models.js';
import { emit, struck } from './events.js';
import { DECORATIONS, blockFor, buildGoal, buildable, materialGoal, place, safeBuild, typesWanted } from './build.js';
import { BUILDS, addItem, placeAt, releaseSlot, reserveSlot, roomFor, unplace } from './items.js';
import { anyWorkFor, continueReachFlood, dig, itemGoal, safeDig, slotGoal, startReachFlood, workGoal } from './jobs.js';
import { D8, search, settle, standable, swimmable, treeAt, walkable } from './path.js';
import { mulberry } from '../util/math.js';
import { DIG_T } from '../world/blocks.js';
import { computeShade } from '../world/gen.js';

const {
  size: CREW,
  walkSpeed: SPEED,
  swimSpeed: SWIM_SPEED,
  work: WORK,
  jobs: JOBS,
  names: NAMES,
  skins: SKINS,
  hairColours: HAIR_COLOURS,
  shirts: SHIRTS,
  trousers: TROUSERS,
} = CFG.crew;
const BUSH_REGROW_SECONDS = CFG.nature.bushes.regrowSeconds;

// Timings, in seconds unless the name says ms.
const WALK_ANIMATION_SPEED = 9; // walk-cycle radians per second
const TURN_RATE = 12; // how fast people turn to face where they walk
const STEP_HOP = 0.35; // how high people bob when stepping up or down a block
const WANDER_AFTER_IDLE = 5;
const WANDER_RANGE = 6; // blocks in each direction
const WANDER_ATTEMPTS = 12;
const REACH_REFRESH_MS = 3000; // how often W.reach (everywhere the crew can walk) is recomputed while digging
const SKIP_UNSTORABLE_MS = 20000; // haulers ignore an item dropped for lack of stockpile room this long
const RESCAN_JITTER_MS = 800; // spread rescans out so the crew doesn't search all in the same frame
const AFTER_GIVING_UP_MS = 1500; // a digger who gave up waits this long before looking for work again
const DIAGONAL = 1.414;

// A felled tree tips over for TREE_FALL_SECONDS, bounces for a moment, and is replaced by logs at TREE_DONE_SECONDS.
const TREE_FALL_SECONDS = 1.15;
const TREE_DONE_SECONDS = 1.9;
const TREE_FALL_ANGLE = 1.5; // radians: lying on the ground
const LOGS_DISTANCE = 3; // how far from the stump the logs land, times the tree's size

// One swing of an axe takes 0.85 s; the tree shakes after 72% of each swing, when the blade lands.
const SWING_SECONDS = 0.85;
const SWING_STRIKE = 0.72;
const SWING_AFTER_STRIKE = 0.28; // the rest of the swing (kept as its own literal: 1 - 0.72 isn't exactly 0.28)

function createCrew(W, hooks = {}, people = null) {
  const say = hooks.say || (() => {});
  const dug = hooks.dug || (() => {});
  const built = hooks.built || (() => {});
  const felled = hooks.felled || (() => {});
  const rand = hooks.rand || Math.random;
  const cellIndex = (x, y, z) => x + W.N * (z + W.N * y);
  const cits = [];

  if (people) loadPeople(people);
  else spawnPeople();

  /** Saved people (from sim/save.js restore) load idle where they stood, keeping what they carry and their orders. */
  function loadPeople(saved) {
    for (const person of saved) {
      cits.push({
        id: person.id,
        name: person.name,
        look: person.look,
        parts: null,
        c: person.c.slice(),
        px: person.c[0] + 0.5,
        py: person.c[1],
        pz: person.c[2] + 0.5,
        sink: swimmable(W, ...person.c) ? 1 : 0,
        face: person.face,
        path: null,
        pi: 0,
        u: 0,
        mode: 'idle',
        job: null,
        phase: 0,
        act: 0,
        dur: 1,
        idle: 0,
        scan: person.id * 300,
        carry: person.carry,
        moves: person.moves.map((move) => move.slice()),
      });
    }
  }

  /** New people spawn near the middle of the map, on its largest stretch of walkable land, with random looks. */
  function spawnPeople() {
    const N = W.N;
    const centre = N >> 1;
    // the nearest column to the centre, ring by ring, that is in the largest land region and above water
    let homeX = centre;
    let homeZ = centre;
    findHome: for (let ring = 0; ring < N; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== ring) continue;
          const x = centre + dx;
          const z = centre + dz;
          if (W.lab[x + N * z] === W.big && W.hm[x + N * z] > W.sea) {
            homeX = x;
            homeZ = z;
            break findHome;
          }
        }
      }
    }
    const home = [homeX, W.hm[homeX + N * homeZ] + 1, homeZ];

    // up to 40 standing spots around home, nearest first; people spread out over them
    const spots = [];
    search(W, home, (x, y, z) => {
      spots.push([x, y, z]);
      return spots.length >= 40;
    }, null, 3000);

    // looks and names come from the world's seed, so the same world always has the same crew
    const random = mulberry(W.seed + 7);
    const pick = (list) => list[(random() * list.length) | 0];
    const namesUsed = new Set();
    for (let id = 0; id < CREW; id++) {
      let name;
      do name = pick(NAMES);
      while (namesUsed.has(name));
      namesUsed.add(name);
      const look = { skin: pick(SKINS), hair: pick(HAIR_COLOURS), shirt: pick(SHIRTS), pants: pick(TROUSERS), style: pick(HAIRS) };
      const cell = (spots[id * 9] || spots[spots.length - 1] || home).slice();
      cits.push({
        id,
        name,
        look,
        parts: null,
        c: cell,
        px: cell[0] + 0.5,
        py: cell[1],
        pz: cell[2] + 0.5,
        sink: 0,
        face: random() * 6.28,
        path: null,
        pi: 0,
        u: 0,
        mode: 'idle',
        job: null,
        phase: 0,
        act: 0,
        dur: 1,
        idle: random() * 4,
        scan: id * 300,
        carry: null,
        moves: [],
      });
    }
  }

  // Jobs. A job is { type, ... }:
  //   mine { i, b }      dig block i at position b      fell { t }   fell tree t
  //   forage { b }       pick bush b                     pick { it }  pick up item it (forBuild: to build with)
  //   drop { k, sl }     put the carried item on tile sl at cell k
  //   build { m, i, b }  fill marked cell i (mark m, position b) with the carried item, or fit a door or window
  //   move, wander, aside   walk somewhere (a player order, idle wandering, or stepping off a marked block)
  // Claims stop two people taking the same block, tree, bush, item or tile; they are released whenever a job ends.

  /** Releases whatever the person's job had claimed. */
  function release(person) {
    const job = person.job;
    if (!job) return;
    if (job.type === 'mine' && W.claim.get(job.i) === person.id) W.claim.delete(job.i);
    if (job.type === 'fell' && job.t.claim === person.id) job.t.claim = null;
    if (job.type === 'forage' && job.b.claim === person.id) job.b.claim = null;
    if (job.type === 'pick') job.it.res = false;
    if (job.type === 'drop') releaseSlot(job.sl);
    if (job.type === 'build' && job.m.claim === person.id) job.m.claim = null;
  }

  /** Ends the job. Finishing a job looks for work straight away; finishing a wander keeps the back-off. */
  function done(person) {
    if (person.job?.type !== 'wander') person.scan = 0;
    person.job = null;
    person.mode = 'idle';
    person.idle = 0;
    person.path = null;
  }

  /** Abandons the job, releasing its claims (and standing a half-chopped tree back up). */
  function abort(person) {
    release(person);
    if (person.job && person.job.type === 'fell' && person.mode === 'work') person.job.t.tilt = 0;
    done(person);
  }

  /** The cells other people stand in or are stepping into. */
  function occupiedBy(others, me) {
    const cells = new Set();
    for (const other of others) {
      if (other === me) continue;
      cells.add(cellIndex(...other.c));
      if (other.path && other.pi < other.path.length) cells.add(cellIndex(...other.path[other.pi]));
    }
    return cells;
  }

  /** Starts a job: claims what it needs and walks `route` (a search() result) to it. */
  function go(person, job, route) {
    person.job = job;
    if (job.type === 'mine') {
      W.claim.set(job.i, person.id);
      // the first person to take a block in a strip of a big dig owns that strip
      const strip = W.part.get(job.i);
      if (strip !== undefined && !W.owner.has(strip)) W.owner.set(strip, person.id);
    }
    if (job.type === 'fell') job.t.claim = person.id;
    if (job.type === 'forage') job.b.claim = person.id;
    if (job.type === 'pick') job.it.res = true;
    if (job.type === 'drop') reserveSlot(job.sl, person.carry.type);
    if (job.type === 'build') job.m.claim = person.id;
    person.path = route.path;
    person.pi = 0;
    person.u = 0;
    person.mode = 'walk';
    if (!route.path.length) arrive(person);
  }

  /** Puts down what the person carries, where they stand. With `skipForAWhile`, haulers leave it alone for a while. */
  function dropCarry(person, skipForAWhile, now) {
    const item = person.carry;
    if (!item) return;
    person.carry = null;
    item.x = person.c[0];
    item.z = person.c[2];
    item.y = settle(W, item.x, person.c[1], item.z);
    item.skip = skipForAWhile ? now + SKIP_UNSTORABLE_MS : 0;
    placeAt(W, item);
  }

  /**
   * Decides what an idle person does next, in order: step off a block marked for digging (or out of a cell marked
   * for building), follow a move order, build with or deliver what they carry, take the nearest dig, fell or forage
   * job, fetch material for building, haul a loose item to a stockpile. Returns true if they got something to do.
   */
  function think(person, now) {
    // nobody idles on a block marked for digging, or where a block is to go
    const here = cellIndex(...person.c);
    if ((W.des[here - W.N * W.N] || W.build.has(here)) && !person.moves.length) {
      stepAside(person);
      if (person.job) return true;
    }

    if (person.moves.length) {
      const target = person.moves.shift();
      const route = search(W, person.c, (x, y, z) => x === target[0] && y === target[1] && z === target[2], target);
      if (!route) {
        say(`${person.name} can't get there`);
        return true;
      }
      go(person, { type: 'move' }, route);
      return true;
    }

    if (person.carry) {
      const type = person.carry.type;
      // build with it if a marked cell is waiting for it
      if (BUILDS[type] && typesWanted(W, person.id, new Map()).has(type)) {
        const route = search(W, person.c, buildGoal(W, person.id, new Set([type]), occupiedBy(cits, person)));
        if (route) {
          go(person, route.res, route);
          return true;
        }
      }
      // otherwise to a stockpile: a tile already holding this type first, then any tile with room
      const route = search(W, person.c, slotGoal(W, type, true), null, 20000) || search(W, person.c, slotGoal(W, type, false));
      if (route) {
        go(person, route.res, route);
        return true;
      }
      dropCarry(person, true, now);
      say('No reachable stockpile space');
      return true;
    }

    if (person.scan > now) return false;

    if (anyWorkFor(W, person.id)) {
      const occupied = occupiedBy(cits, person);
      const stripIsMine = (strip) => {
        const owner = W.owner.get(strip);
        return owner === undefined || owner === person.id;
      };
      // big digs are split into strips, one per person, so the crew spreads out: own strip first
      let route = null;
      if (W.part.size) {
        const inMyStrips = (block) => {
          const strip = W.part.get(block);
          return strip === undefined || stripIsMine(strip);
        };
        route = search(W, person.c, workGoal(W, person.id, occupied, inMyStrips), null, 30000);
      }
      if (!route) {
        // nothing left in my strips: give them up and take any work
        for (const [strip, owner] of [...W.owner]) if (owner === person.id) W.owner.delete(strip);
        route = search(W, person.c, workGoal(W, person.id, occupied, null));
      }
      if (route) {
        person.miss = 0;
        go(person, route.res, route);
        return true;
      }
    }

    if (W.build.size) {
      const route = findBuildWork(person);
      if (route) {
        person.miss = 0;
        go(person, route.res, route);
        return true;
      }
    }

    if (W.itemAt.size && W.slots.size) {
      const typesWithRoom = roomFor(W);
      if (!typesWithRoom || typesWithRoom.size) {
        const route = search(W, person.c, itemGoal(W, now, typesWithRoom));
        if (route) {
          person.miss = 0;
          go(person, route.res, route);
          return true;
        }
      }
    }

    // Nothing reachable. Each failed search floods everywhere this person can reach, so wait longer after each
    // one (player orders reset this through miss = 0, scan = 0).
    person.miss = (person.miss || 0) + 1;
    const waitSeconds = Math.min(JOBS.rescanSeconds * 2 ** (person.miss - 1), JOBS.maxRescanSeconds);
    person.scan = now + waitSeconds * 1000 + rand() * RESCAN_JITTER_MS;
    return false;
  }

  /**
   * Building work: a door or window to fit (they need no material), or else a route to material for building: only
   * for item types that marked cells are waiting for (beyond what others are already fetching) and that lie
   * somewhere, and only once a cell that can be built is known to be within reach, so nobody fetches material for a
   * job they can't do.
   */
  function findBuildWork(person) {
    const occupied = occupiedBy(cits, person);
    const decorations = new Set([...typesWanted(W, person.id, new Map())].filter((type) => DECORATIONS[type]));
    if (decorations.size) {
      const route = search(W, person.c, buildGoal(W, person.id, decorations, occupied));
      if (route) return route;
    }
    const fetching = new Map();
    const carried = new Set();
    for (const other of cits) {
      if (other.carry) carried.add(other.carry);
      if (other === person || other.job?.type !== 'pick' || !other.job.forBuild) continue;
      fetching.set(other.job.it.type, (fetching.get(other.job.it.type) || 0) + 1);
    }
    const wanted = typesWanted(W, person.id, fetching);
    for (const type of wanted) {
      const lying = !DECORATIONS[type] && W.items.some((item) => item.type === type && !item.res && !carried.has(item));
      if (!lying) wanted.delete(type);
    }
    if (!wanted.size) return null;
    const site = search(W, person.c, buildGoal(W, person.id, wanted, occupied));
    if (!site) return null;
    return search(W, person.c, materialGoal(W, new Set([site.res.m.type])));
  }

  /** Moves someone onto a neighbouring cell that isn't marked for digging (they're in a digger's way). */
  function stepAside(person) {
    if (person.mode === 'walk' && person.job?.type === 'aside') return;
    const N = W.N;
    for (const [dx, dz] of D8) {
      for (const dy of [0, 1, -1]) {
        const x = person.c[0] + dx;
        const y = person.c[1] + dy;
        const z = person.c[2] + dz;
        if (!walkable(W, x, y, z) || W.des[x + N * (z + N * (y - 1))] || W.build.has(x + N * (z + N * y))) continue;
        const route = search(W, person.c, (a, b, c) => a === x && b === y && c === z, [x, y, z], 200);
        if (route) {
          release(person);
          go(person, { type: 'aside' }, route);
          return;
        }
      }
    }
  }

  /** Turns the person to face column (x, z). */
  function faceTo(person, x, z) {
    if (x !== person.c[0] || z !== person.c[2]) person.face = Math.atan2(x - person.c[0], z - person.c[2]);
  }

  /** The person reached the end of their path: start working, or finish the job if it was just a walk. */
  function arrive(person) {
    const job = person.job;
    person.path = null;
    if (job.type === 'mine') {
      if (!W.des[job.i]) return done(person); // someone else dug it, or it was unmarked
      startWork(person, DIG_T[W.vox[job.i]] || WORK.digSecondsFallback, job.b[0], job.b[2]);
    } else if (job.type === 'fell') {
      if (job.t.gone || !job.t.mark) return release(person), done(person);
      startWork(person, WORK.fellSeconds, job.t.x, job.t.z);
    } else if (job.type === 'forage') {
      if (job.b.gone || !job.b.ripe || !job.b.mark) return release(person), done(person);
      startWork(person, WORK.forageSeconds, job.b.x, job.b.z);
    } else if (job.type === 'build') {
      const materialMissing = !DECORATIONS[job.m.type] && !person.carry;
      if (W.build.get(job.i) !== job.m || materialMissing) return release(person), done(person);
      startWork(person, WORK.buildSeconds, job.b[0], job.b[2]);
    } else if (job.type === 'pick') {
      job.it.res = false;
      unplace(W, job.it);
      person.carry = job.it;
      done(person);
    } else if (job.type === 'drop') {
      const item = person.carry;
      person.carry = null;
      releaseSlot(job.sl);
      item.x = person.c[0];
      item.y = person.c[1];
      item.z = person.c[2];
      placeAt(W, item);
      emit('drop', item.x, item.y, item.z, item.type);
      done(person);
    } else {
      done(person);
    }
  }

  function startWork(person, seconds, faceX, faceZ) {
    person.mode = 'work';
    person.act = 0;
    person.dur = seconds;
    faceTo(person, faceX, faceZ);
  }

  /** A felled tree has landed: it becomes logs, a few blocks away where it fell (or at the stump). */
  function treeLanded(tree) {
    tree.gone = true;
    tree.mark = false;
    tree.claim = null;
    W.tgrid[tree.x + W.N * tree.z] = 0;
    emit('fall', tree.x, tree.y, tree.z);
    let logsX = Math.round(tree.x + Math.sin(tree.fd) * LOGS_DISTANCE * tree.s);
    let logsZ = Math.round(tree.z + Math.cos(tree.fd) * LOGS_DISTANCE * tree.s);
    const landsBadly = logsX < 0 || logsZ < 0 || logsX >= W.N || logsZ >= W.N || W.hm[logsX + W.N * logsZ] < W.sea || treeAt(W, logsX, logsZ);
    if (landsBadly) {
      logsX = tree.x;
      logsZ = tree.z;
    }
    const logs = addItem(W, 'logs', logsX, W.hm[logsX + W.N * logsZ] + 1, logsZ);
    logs.rot = tree.fd + Math.PI / 2;
    computeShade(W);
    felled(tree);
  }

  function finishDig(job, person) {
    const [x, y, z] = job.b;
    emit('break', x, y, z, W.vox[job.i]);
    dig(W, x, y, z);
    dug(job.b, person);
  }

  /** Advances one person by `dt` seconds: walking, working, or deciding what to do. */
  function step(person, dt, now) {
    if (person.mode === 'walk') walkStep(person, dt, now);
    else if (person.mode === 'work') workStep(person, dt, now);
    else if (!think(person, now)) idleStep(person, dt);
  }

  function walkStep(person, dt, now) {
    person.phase += dt * WALK_ANIMATION_SPEED;
    const [nextX, nextY, nextZ] = person.path[person.pi];
    const here = person.c;
    // the way may have been dug away or blocked since the path was planned
    if (person.u === 0 && !walkable(W, nextX, nextY, nextZ)) {
      abort(person);
      return;
    }
    const swimmingHere = swimmable(W, ...here) ? 1 : 0;
    const swimmingThere = swimmable(W, nextX, nextY, nextZ) ? 1 : 0;
    const stepLength = nextX !== here[0] && nextZ !== here[2] ? DIAGONAL : 1;
    person.u += (dt * (swimmingHere || swimmingThere ? SWIM_SPEED : SPEED)) / stepLength;

    // turn smoothly toward the direction of travel, the short way round
    const wantFace = Math.atan2(nextX - here[0], nextZ - here[2]);
    let turn = wantFace - person.face;
    turn = Math.atan2(Math.sin(turn), Math.cos(turn));
    person.face += turn * Math.min(1, dt * TURN_RATE);

    const progress = Math.min(person.u, 1);
    person.sink = swimmingHere + (swimmingThere - swimmingHere) * progress;
    person.px = here[0] + 0.5 + (nextX - here[0]) * progress;
    person.pz = here[2] + 0.5 + (nextZ - here[2]) * progress;
    const hop = nextY !== here[1] ? Math.sin(Math.PI * progress) * STEP_HOP : 0;
    person.py = here[1] + (nextY - here[1]) * progress + hop;

    if (person.u >= 1) {
      person.c = [nextX, nextY, nextZ];
      person.u = 0;
      person.pi++;
      // a wanderer stops for an order, or for work once their back-off is over
      const workWaiting = (W.desSet.size || W.build.size) && person.scan <= now;
      if (person.job.type === 'wander' && (person.moves.length || workWaiting)) done(person);
      else if (person.pi >= person.path.length) arrive(person);
    }
  }

  function workStep(person, dt, now) {
    const job = person.job;
    const swingProgress = (person.act % SWING_SECONDS) / SWING_SECONDS;
    const actBefore = person.act;
    if (job.type === 'mine') digStep(person, job, dt, now, actBefore);
    else if (job.type === 'build') buildStep(person, job, dt, now, actBefore);
    else if (job.type === 'forage') forageStep(person, job, dt);
    else fellStep(person, job, dt, actBefore, swingProgress);
  }

  function digStep(person, job, dt, now, actBefore) {
    if (!W.des[job.i]) return done(person);
    // never dig the block under someone: hold just short of finishing until they step off
    const cellAbove = job.i + W.N * W.N;
    const standingOnIt = cits.find((other) => other !== person && cellIndex(...other.c) === cellAbove);
    person.act = standingOnIt ? Math.min(person.act, person.dur * 0.95) : person.act + dt;
    if (standingOnIt) {
      person.wait = (person.wait || 0) + dt;
      if (standingOnIt.mode === 'idle' || standingOnIt.job?.type === 'wander') stepAside(standingOnIt);
      if (person.wait > JOBS.giveUpSeconds) {
        person.wait = 0;
        release(person);
        person.scan = now + AFTER_GIVING_UP_MS;
        return done(person);
      }
    } else {
      person.wait = 0;
    }
    if (struck(actBefore, person.act)) emit('dig', job.b[0], job.b[1], job.b[2], W.vox[job.i]);
    if (person.act >= person.dur) {
      // checked again now: two digs that were each safe when chosen can together strand someone
      if (!(W.force && W.force.has(job.i)) && !safeDig(W, person.c, job.b)) {
        (W.bad || (W.bad = new Map())).set(job.i, now);
        release(person);
        return done(person);
      }
      finishDig(job, person);
      done(person);
    }
  }

  /** Who stands in cell `cell`, or is stepping into it, other than `person`; or undefined. */
  function someoneIn(cell, person) {
    return cits.find((other) => {
      if (other === person) return false;
      if (cellIndex(...other.c) === cell) return true;
      return other.path && other.pi < other.path.length && cellIndex(...other.path[other.pi]) === cell;
    });
  }

  function buildStep(person, job, dt, now, actBefore) {
    // a decoration needs no material; a block is built from the item carried
    const item = DECORATIONS[job.m.type] ? null : person.carry;
    if (W.build.get(job.i) !== job.m || (!item && !DECORATIONS[job.m.type])) {
      release(person);
      return done(person);
    }
    // never build where someone stands or is stepping: hold just short of finishing until they move
    const inTheWay = someoneIn(job.i, person);
    person.act = inTheWay ? Math.min(person.act, person.dur * 0.95) : person.act + dt;
    if (inTheWay) {
      person.wait = (person.wait || 0) + dt;
      if (inTheWay.mode === 'idle' || inTheWay.job?.type === 'wander') stepAside(inTheWay);
      if (person.wait > JOBS.giveUpSeconds) {
        person.wait = 0;
        release(person);
        person.scan = now + AFTER_GIVING_UP_MS;
        return done(person);
      }
    } else {
      person.wait = 0;
    }
    const blockId = blockFor(job.m.type);
    if (struck(actBefore, person.act)) emit('knock', job.b[0], job.b[1], job.b[2], blockId);
    if (person.act < person.dur) return;
    // checked again now: the cell may have changed, and two separately safe blocks can together strand someone
    const [x, y, z] = job.b;
    if (!buildable(W, x, y, z, blockId) || !safeBuild(W, person.c, job.b, blockId, occupiedBy(cits, person))) {
      (W.bad || (W.bad = new Map())).set(job.i, now);
      release(person);
      return done(person);
    }
    place(W, x, y, z, blockId, person.c);
    if (item) {
      person.carry = null;
      W.items.splice(W.items.indexOf(item), 1);
    }
    emit('build', x, y, z, blockId);
    built(job.b, person);
    release(person);
    done(person);
  }

  function forageStep(person, job, dt) {
    person.act += dt;
    const bush = job.b;
    if (bush.gone || !bush.ripe || !bush.mark) {
      release(person);
      return done(person);
    }
    if (person.act >= person.dur) {
      bush.ripe = false;
      bush.regrow = W.time + BUSH_REGROW_SECONDS;
      addItem(W, 'berries', bush.x, bush.y, bush.z);
      emit('forage', bush.x, bush.y, bush.z);
      W.bushDirty = true;
      release(person);
      done(person);
    }
  }

  function fellStep(person, job, dt, actBefore, swingProgress) {
    person.act += dt;
    const tree = job.t;
    if (!tree.mark) {
      tree.tilt = 0;
      release(person);
      return done(person);
    }
    if (struck(actBefore, person.act)) emit('chop', tree.x, tree.y, tree.z);
    // the tree will fall away from the feller, and shakes a little after each blow
    tree.fd = Math.atan2(tree.x - person.c[0], tree.z - person.c[2]);
    tree.tilt = swingProgress > SWING_STRIKE ? 0.045 * Math.sin(((swingProgress - SWING_STRIKE) / SWING_AFTER_STRIKE) * Math.PI) : 0;
    if (person.act >= person.dur) {
      tree.state = 1; // falling; update() animates it and calls treeLanded
      tree.ft = 0;
      tree.tilt = 0;
      emit('creak', tree.x, tree.y, tree.z);
      done(person);
    }
  }

  /** Nothing to do: after a while idle, walk to a random spot nearby. */
  function idleStep(person, dt) {
    person.idle += dt;
    if (person.idle <= WANDER_AFTER_IDLE) return;
    person.idle = rand() * 2;
    for (let attempt = 0; attempt < WANDER_ATTEMPTS; attempt++) {
      const x = person.c[0] + ((rand() * (2 * WANDER_RANGE + 1)) | 0) - WANDER_RANGE;
      const z = person.c[2] + ((rand() * (2 * WANDER_RANGE + 1)) | 0) - WANDER_RANGE;
      if (x < 0 || z < 0 || x >= W.N || z >= W.N) continue;
      const y = W.hm[x + W.N * z] + 1;
      if (Math.abs(y - person.c[1]) < 5 && standable(W, x, y, z)) {
        const route = search(W, person.c, (a, b, c) => a === x && b === y && c === z, [x, y, z], 3000);
        if (route) {
          go(person, { type: 'wander' }, route);
          break;
        }
      }
    }
  }

  /**
   * Keeps W.reach (everywhere the crew can walk, used to tell which marked blocks anyone can work) fresh while digs
   * are marked: a new flood every REACH_REFRESH_MS, done a slice per update so it never stalls a frame.
   */
  function refreshReach(now) {
    if (!W.desSet.size) {
      W.reachFlood = null;
      return;
    }
    if (!W.reachFlood && (!W.reachT || now - W.reachT > REACH_REFRESH_MS)) {
      W.reachT = now;
      startReachFlood(W, cits.map((person) => person.c));
    }
    if (W.reachFlood) continueReachFlood(W, JOBS.reachCellsPerUpdate);
  }

  /** Advances the world's living parts and every person by `dt` seconds; `now` is the game clock in ms. */
  function update(dt, now) {
    W.now = now;
    W.time += dt;

    for (const bush of W.bushes) {
      if (!bush.ripe && !bush.gone && W.time >= bush.regrow) {
        bush.ripe = true;
        W.bushDirty = true;
      }
    }

    // falling trees: tip over (speeding up), bounce once on the ground, then turn into logs
    for (const tree of W.trees) {
      if (tree.state !== 1) continue;
      tree.ft += dt;
      const fallen = Math.min(1, tree.ft / TREE_FALL_SECONDS);
      const sinceLanding = tree.ft - TREE_FALL_SECONDS;
      const bounce = tree.ft > TREE_FALL_SECONDS ? Math.sin(sinceLanding * 14) * 0.05 * Math.max(0, 1 - sinceLanding * 3) : 0;
      tree.tilt = TREE_FALL_ANGLE * fallen * fallen + bounce;
      if (tree.ft > TREE_DONE_SECONDS) {
        tree.state = 2;
        treeLanded(tree);
      }
    }

    refreshReach(now);

    for (const person of cits) step(person, dt, now);
  }

  return { cits, update, think, step, go, done, abort, release, stepAside };
}

export { CREW, SPEED, JOBS, createCrew };
