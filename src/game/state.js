// State shared by the game shell. Other modules import these and read them directly (ES live bindings), but
// imported bindings are read-only, so they change them only through set.<name>(value).
import { H } from '../world/blocks.js';

let speed = 1; // simulation speed multiplier (0 is paused)
let W = null; // the world
let cut = H - 1; // the cut level: layers above it are hidden or ghosted
let sel = null; // the selected block, person, tree, bush or item, shown on the card
let follow = null; // the person the camera follows
let cits = []; // the crew
let tool = 'inspect'; // the active tool
let drag = null; // the region being dragged out with a tool
let msg = ''; // a short message in the status pill
let msgT = 0; // seconds the message keeps showing
let depth = 1; // how many blocks deep the Dig tool digs
let buildType = 'stone'; // the item type the Build tool builds from (stone or logs)
let buildHeight = 1; // how many blocks high the Build tool builds
let buildShape = 'solid'; // 'solid' fills the dragged area, 'outline' only its edges (walls)

const set = {
  speed: (value) => {
    speed = value;
  },
  W: (value) => {
    W = value;
  },
  cut: (value) => {
    cut = value;
  },
  sel: (value) => {
    sel = value;
  },
  follow: (value) => {
    follow = value;
  },
  cits: (value) => {
    cits = value;
  },
  tool: (value) => {
    tool = value;
  },
  drag: (value) => {
    drag = value;
  },
  msg: (value) => {
    msg = value;
  },
  msgT: (value) => {
    msgT = value;
  },
  depth: (value) => {
    depth = value;
  },
  buildType: (value) => {
    buildType = value;
  },
  buildHeight: (value) => {
    buildHeight = value;
  },
  buildShape: (value) => {
    buildShape = value;
  },
};

/** Whether layer y is shown (at or below the cut level, or the cut is above everything). */
const vis = (y) => !W || cut >= W.maxY || y <= cut;

/** The index of cell (x, y, z) in the world's arrays. */
const K = (x, y, z) => x + W.N * (z + W.N * y);

export { speed, W, cut, sel, follow, cits, tool, drag, msg, msgT, depth, buildType, buildHeight, buildShape, set, vis, K };
