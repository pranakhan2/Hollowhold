// Where a sound sits for the player: quieter with distance from the camera, panned by where it is on screen.
// Pure maths so it can be tested without a browser.

/**
 * eye: the camera position; right: the camera's unit right vector; position: the sound's position; hearingDistance:
 * how far away a sound is still at full volume, roughly. Returns { gain, pan }.
 */
export function placeSound(eye, right, position, hearingDistance) {
  const dx = position[0] - eye[0];
  const dy = position[1] - eye[1];
  const dz = position[2] - eye[2];
  const distance = Math.hypot(dx, dy, dz);
  const gain = Math.min(1, hearingDistance / (distance + 5));
  // how far to the side it is, softened up close so a sound at your feet isn't hard left or right
  const side = (dx * right[0] + dy * right[1] + dz * right[2]) / (distance + 4);
  return { gain, pan: Math.max(-0.8, Math.min(0.8, side * 1.2)) };
}
