// Where a sound sits for the player: quieter with distance from the camera, panned by where it is on screen.
// Pure maths so it can be tested without a browser.
// eye: camera position; right: the camera's unit right vector; p: the sound's position; ref: hearing distance
export function placeSound(eye, right, p, ref) {
  const dx = p[0] - eye[0], dy = p[1] - eye[1], dz = p[2] - eye[2], dist = Math.hypot(dx, dy, dz);
  const gain = Math.min(1, ref / (dist + 5));
  const side = (dx * right[0] + dy * right[1] + dz * right[2]) / (dist + 4);
  return { gain, pan: Math.max(-.8, Math.min(.8, side * 1.2)) };
}
