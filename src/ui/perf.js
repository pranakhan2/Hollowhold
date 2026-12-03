// The frame-time readout on the Debug sheet: frames per second, and where each frame's time goes, so a slow phone
// shows whether the simulation, rebuilding terrain meshes, or drawing is the bottleneck.
//
// The browser can't tell us how long the graphics chip takes (timer queries are missing on most phones), so it
// shows up indirectly: when the time between frames is much longer than the work we measured, the GPU (or the
// browser) is what we're waiting for.
import { $ } from './dom.js';

const REPORT_EVERY_MS = 1000;

let windowStart = 0;
let lastFrameAt = 0;
const totals = { frames: 0, interval: 0, worst: 0, sim: 0, mesh: 0, draw: 0 };

function resetTotals(nowMs) {
  windowStart = nowMs;
  totals.frames = 0;
  totals.interval = 0;
  totals.worst = 0;
  totals.sim = 0;
  totals.mesh = 0;
  totals.draw = 0;
}

/**
 * Records one frame that began at `nowMs` (the requestAnimationFrame time) and spent `simMs` stepping the crew and
 * world, `meshMs` rebuilding changed chunks and bushes, and `drawMs` issuing the drawing. Once a second, writes the
 * averages to the Debug sheet if it is open.
 */
function recordFrame(nowMs, simMs, meshMs, drawMs) {
  if (lastFrameAt) {
    const interval = nowMs - lastFrameAt;
    totals.frames++;
    totals.interval += interval;
    totals.worst = Math.max(totals.worst, interval);
    totals.sim += simMs;
    totals.mesh += meshMs;
    totals.draw += drawMs;
  } else {
    resetTotals(nowMs);
  }
  lastFrameAt = nowMs;
  if (nowMs - windowStart < REPORT_EVERY_MS || !totals.frames) return;
  if ($('s-debug').classList.contains('open')) showReport();
  resetTotals(nowMs);
}

function showReport() {
  const average = (total) => total / totals.frames;
  const milliseconds = (ms) => `${ms.toFixed(1)} ms`;
  const frameMs = average(totals.interval);
  $('perf-frame').textContent = `${milliseconds(frameMs)}, ${Math.round(1000 / frameMs)} fps, worst ${Math.round(totals.worst)} ms`;
  $('perf-sim').textContent = milliseconds(average(totals.sim));
  $('perf-mesh').textContent = milliseconds(average(totals.mesh));
  $('perf-draw').textContent = milliseconds(average(totals.draw));
}

// a hidden page gets no frames; the first one back would otherwise count as a stall of however long it was away
document.addEventListener('visibilitychange', () => {
  lastFrameAt = 0;
});

export { recordFrame };
