// What happened in the world since the last frame: the crew pushes events, and the audio module drains them each
// frame. Kept tiny and free of browser APIs, so other listeners (messages, tests) can use it later.

/** Events not yet handled, oldest first. */
const events = [];

/** At most this many events wait at once, so a burst can't build up a backlog of sounds. */
const MAX_WAITING = 64;

/**
 * Records that something happened at block (x, y, z). `type` says what (such as 'break' or 'fall'), and `kind`
 * gives detail (such as which block broke). The position is stored at the block's centre.
 */
function emit(type, x, y, z, kind) {
  if (events.length < MAX_WAITING) events.push({ type, x: x + 0.5, y: y + 0.5, z: z + 0.5, kind });
}

// A tool swing lands when its animation passes 72% of each 0.85 s cycle, the same moment a tree starts to shake.
const SWING_SECONDS = 0.85;
const STRIKE_POINT = 0.612; // 72% of a swing

/** Whether a tool strike landed while a worker's action time went from `before` to `after` seconds. */
const struck = (before, after) =>
  Math.floor((after - STRIKE_POINT) / SWING_SECONDS) > Math.floor((before - STRIKE_POINT) / SWING_SECONDS);

export { events, emit, struck };
