// People as three.js objects. Each person is a small tree of parts built from models.js humanGeo:
//
//   figure (at the person's feet, turned to face their way, scaled)
//   ├─ legL, legR         hinged at the hip
//   └─ upper              bobs while walking
//      ├─ body
//      ├─ armL            hinged at the shoulder
//      └─ armR            likewise; holds one of three arms: empty-handed, with a pick, or with an axe
//
// poseFigure() swings the hinges for walking, swimming, working and carrying.
import { CFG } from '../config.js';
import { humanGeo } from '../models.js';
import { ORDER, THREE, figureMaterial, geometryFrom, world } from './scene.js';

const SCALE = CFG.crew.drawScale;
const SINK = CFG.crew.swimSink;
const HIP_HEIGHT = 0.36;
const HIP_OFFSET = 0.09;
const SHOULDER_HEIGHT = 0.7;
const SHOULDER_OFFSET = 0.255;
const TOOL_SWING_SECONDS = 0.85;

/** A mesh for one body part (a models.js Geo). */
function partMesh(shape) {
  const mesh = new THREE.Mesh(geometryFrom(shape), figureMaterial);
  mesh.renderOrder = ORDER.models;
  return mesh;
}

/** An empty hinge at (x, y) holding `meshes`; turning it about x swings them. */
function hinge(x, y, ...meshes) {
  const joint = new THREE.Group();
  joint.position.set(x, y, 0);
  joint.add(...meshes);
  return joint;
}

/** Builds the figure for a person with appearance `look` and adds it to the world. */
function createFigure(look) {
  const shapes = humanGeo(look);
  const hands = { empty: partMesh(shapes.armE), pick: partMesh(shapes.armP), axe: partMesh(shapes.armR) };
  const figure = {
    root: new THREE.Group(),
    upper: new THREE.Group(),
    legL: hinge(-HIP_OFFSET, HIP_HEIGHT, partMesh(shapes.legL)),
    legR: hinge(HIP_OFFSET, HIP_HEIGHT, partMesh(shapes.legR)),
    armL: hinge(-SHOULDER_OFFSET, SHOULDER_HEIGHT, partMesh(shapes.armL)),
    armR: hinge(SHOULDER_OFFSET, SHOULDER_HEIGHT, hands.empty, hands.pick, hands.axe),
    hands,
  };
  figure.upper.add(partMesh(shapes.body), figure.armL, figure.armR);
  figure.root.add(figure.legL, figure.legR, figure.upper);
  figure.root.scale.setScalar(SCALE);
  world.add(figure.root);
  return figure;
}

/** Takes a figure out of the world and frees its meshes. */
function disposeFigure(figure) {
  figure.root.removeFromParent();
  figure.root.traverse((object) => object.geometry?.dispose());
}

/**
 * How far down a person is drawn for swimming. c.sink (0 to 1) is eased in and out by the crew step; a swimmer
 * floats with the water line about chest-high and bobs.
 */
function sunk(person, time) {
  const sinkAmount = person.sink || 0;
  if (!sinkAmount) return 0;
  return -SINK * sinkAmount + 0.04 * sinkAmount * Math.sin(time * 2.2 + person.id * 1.7);
}

/** Which arm the right shoulder shows: a pick for digging and building, an axe for felling, otherwise a bare hand. */
function handFor(person) {
  if (person.mode !== 'work') return 'empty';
  if (person.job.type === 'mine' || person.job.type === 'build') return 'pick';
  return person.job.type === 'fell' ? 'axe' : 'empty';
}

/** Moves a person's figure to where they are and swings legs and arms for walking, swimming or work. */
function poseFigure(person, time) {
  const figure = person.figure;
  const swimming = (person.sink || 0) > 0.5 && person.mode !== 'work';
  const walking = person.mode === 'walk' && !swimming;
  const working = person.mode === 'work';
  const legSwing = walking ? Math.sin(person.phase) * 0.6 : swimming ? Math.sin(person.phase * 1.4) * 0.25 : 0;

  let rightArm = walking ? -legSwing * 0.8 : 0;
  let leftArm = walking ? legSwing * 0.8 : 0;
  if (swimming) {
    const stroke = person.phase * 0.7;
    rightArm = -1.6 + 1.2 * Math.sin(stroke);
    leftArm = -1.6 + 1.2 * Math.sin(stroke + Math.PI);
  }
  if (working && person.job.type === 'forage') {
    rightArm = -1.3 + 0.35 * Math.sin(person.act * 9);
    leftArm = -1.3 + 0.35 * Math.sin(person.act * 9 + 2);
  } else if (working) {
    // a tool swing: raised slowly for 72% of it, then brought down hard
    const swing = (person.act % TOOL_SWING_SECONDS) / TOOL_SWING_SECONDS;
    rightArm = swing < 0.72 ? -1 - 1.8 * (swing / 0.72) : -2.8 + 1.8 * ((swing - 0.72) / 0.28);
    leftArm = rightArm * 0.35;
  }
  if (person.carry) {
    rightArm = leftArm = -1.25;
  }

  figure.root.position.set(person.px, person.py + sunk(person, time), person.pz);
  figure.root.rotation.y = person.face;
  figure.upper.position.y = walking ? Math.abs(Math.sin(person.phase)) * 0.04 : 0;
  figure.legL.rotation.x = legSwing;
  figure.legR.rotation.x = -legSwing;
  figure.armL.rotation.x = leftArm;
  figure.armR.rotation.x = rightArm;
  const hand = handFor(person);
  for (const name in figure.hands) figure.hands[name].visible = name === hand;
}

export { SCALE, createFigure, disposeFigure, poseFigure, sunk };
