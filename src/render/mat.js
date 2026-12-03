// 4x4 matrices for WebGL, as flat 16-number arrays in column-major order.
import { cross, dot, nrm } from '../util/math.js';

/** A perspective projection: vertical field of view (radians), aspect ratio, near and far planes. */
function persp(fieldOfView, aspect, near, far) {
  const focal = 1 / Math.tan(fieldOfView / 2);
  return [focal / aspect, 0, 0, 0, 0, focal, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0];
}

/** A view matrix for a camera at `eye` looking at `centre`, with y up. */
function lookAt(eye, centre) {
  const back = nrm([eye[0] - centre[0], eye[1] - centre[1], eye[2] - centre[2]]);
  const right = nrm(cross([0, 1, 0], back));
  const up = cross(back, right);
  return [
    right[0], up[0], back[0], 0,
    right[1], up[1], back[1], 0,
    right[2], up[2], back[2], 0,
    -dot(right, eye), -dot(up, eye), -dot(back, eye), 1,
  ];
}

/** The matrix product a × b. */
function mul(a, b) {
  const product = new Float32Array(16);
  for (let column = 0; column < 4; column++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[column * 4 + k];
      product[column * 4 + row] = sum;
    }
  }
  return product;
}

/** Translation by (x, y, z). */
const T4 = (x, y, z) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];

/** Rotation by `angle` radians about the y axis. */
function RY4(angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [cos, 0, -sin, 0, 0, 1, 0, 0, sin, 0, cos, 0, 0, 0, 0, 1];
}

/** Rotation by `angle` radians about the x axis. */
function RX4(angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [1, 0, 0, 0, 0, cos, sin, 0, 0, -sin, cos, 0, 0, 0, 0, 1];
}

/** Uniform scaling by `scale`. */
const S4 = (scale) => [scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, scale, 0, 0, 0, 0, 1];

export { persp, lookAt, mul, T4, RY4, RX4, S4 };
