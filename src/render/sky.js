// The sky: a gradient dome, a sun with a soft glow, and drifting clouds, drawn as one full-screen triangle behind
// everything. `sky` is the single source of the light: the terrain shader takes its sun direction and fogs to its
// horizon colour, so the far terrain melts into the sky.
//
// Future day/night and weather go in updateSky: move sky.sun and blend the colours over the day, raise sky.cover
// for overcast or rain. Everything that draws reads these values every frame.
import { CFG } from '../config.js';
import { cross, nrm } from '../util/math.js';
import { FOV, cam } from './camera.js';
import { gl } from './gl.js';

const SKY_CONFIG = CFG.view.sky;
const sky = {
  sun: nrm(SKY_CONFIG.sunDirection), // unit vector toward the sun
  zenith: SKY_CONFIG.zenith.slice(), // colour straight up
  horizon: SKY_CONFIG.horizon.slice(), // colour at the horizon, also the fog colour
  sunColour: SKY_CONFIG.sunColour.slice(),
  cover: SKY_CONFIG.cloudCover, // 0 to 1: how much of the sky the clouds fill
  wind: SKY_CONFIG.cloudSpeed,
  // how many degrees lower than they really are the clouds and the sun disc are drawn (see config/README.md)
  // (a missing value counts as 0: NaN reaching the shader blanks the whole sky)
  cloudDrop: ((SKY_CONFIG.cloudDrop ?? 0) * Math.PI) / 180,
  sunDrop: ((SKY_CONFIG.sunDrop ?? 0) * Math.PI) / 180,
};

/** Called every frame with the time in seconds. Empty for now: the hook for day and night, and weather. */
function updateSky(time) {}

// The vertex shader makes one triangle that covers the screen from the vertex number alone (no buffers), and gives
// each pixel its view direction: forward uF plus right uR and up uU, scaled by the field of view (uK).
const VS = `#version 300 es
uniform vec3 uF, uR, uU;
uniform vec2 uK;
out vec3 vDirection;
void main() {
  vec2 corner = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1.;
  vDirection = uF + corner.x * uK.x * uR + corner.y * uK.y * uU;
  gl_Position = vec4(corner, 1., 1.);
}`;

const FS = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec3 vDirection;
uniform vec3 uSun, uZen, uHor, uSunC;
uniform float uT, uCover, uWind, uCloudDrop, uSunDrop;
uniform sampler3D uNz;
out vec4 outColour;

float noise(vec3 p) { return texture(uNz, p).r; }
float fbm(vec3 p) {
  return noise(p * .73) * .5 + noise(p * 2.03 + .31) * .25 + noise(p * 4.07 + .67) * .15 + noise(p * 8.13 + .13) * .1;
}

// The camera usually looks well down at the map, so the sky on screen is below the horizon. The clouds and the sun
// are drawn lower than they are (by uCloudDrop and uSunDrop radians), so they show there; the sky's colours (and the
// terrain's fog) stay put. Seen through this, a direction appears that many radians higher than it is.
vec3 lowered(vec3 direction, float drop) {
  float elevation = min(asin(clamp(direction.y, -1., 1.)) + drop, 1.5707);
  vec2 across = direction.xz / max(length(direction.xz), 1e-4);
  return vec3(across.x * cos(elevation), sin(elevation), across.y * cos(elevation));
}

void main() {
  vec3 realDirection = normalize(vDirection);
  vec3 direction = lowered(realDirection, uCloudDrop);
  float height = direction.y;
  float towardSun = max(dot(lowered(realDirection, uSunDrop), uSun), 0.);

  float skyHeight = realDirection.y;
  vec3 colour = mix(uHor, uZen, pow(clamp(skyHeight, 0., 1.), .5));
  colour = mix(colour, uHor * .9, 1. - smoothstep(-.3, 0., skyHeight));
  colour += uSunC * (pow(towardSun, 6.) * .1 + pow(towardSun, 90.) * .35);
  float sunDisc = smoothstep(.99935, .9997, towardSun);

  // No texture() inside a branch on height (see the terrain shader); below the horizon the clouds just fade out.
  {
    // project the view direction onto a flat cloud layer overhead, drifting with the wind
    vec2 drift = vec2(1., .4) * uT * uWind * .0025;
    vec2 cloudPoint = direction.xz / max(height + .1, .05) * .3 + drift;
    // random cloud shapes: fractal noise, slowly changing as it drifts; uCover sets how much of the sky they fill
    float density = fbm(vec3(cloudPoint, uT * uWind * .0004));
    float threshold = mix(.66, .38, uCover);
    float cloud = smoothstep(threshold, threshold + .1, density) * smoothstep(0., .2, height);
    // lit where the cloud thins toward the sun
    float towardSunDensity = fbm(vec3(cloudPoint + uSun.xz * .035, uT * uWind * .0004));
    float lit = clamp(.55 + (density - towardSunDensity) * 5., 0., 1.);
    vec3 cloudColour = mix(vec3(.74, .77, .84), vec3(1., .99, .96), lit)
      * mix(1., .86, smoothstep(threshold + .06, threshold + .3, density))
      + uSunC * pow(towardSun, 8.) * .3;
    colour = mix(colour, cloudColour, cloud * .92);
    sunDisc *= 1. - cloud;
  }
  colour += uSunC * sunDisc;
  outColour = vec4(colour, 1.);
}`;

function compileShader(type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw gl.getShaderInfoLog(shader);
  return shader;
}

const program = gl.createProgram();
gl.attachShader(program, compileShader(gl.VERTEX_SHADER, VS));
gl.attachShader(program, compileShader(gl.FRAGMENT_SHADER, FS));
gl.linkProgram(program);

const U = {};
for (const name of ['uF', 'uR', 'uU', 'uK', 'uSun', 'uZen', 'uHor', 'uSunC', 'uT', 'uCover', 'uWind', 'uCloudDrop', 'uSunDrop', 'uNz']) {
  U[name] = gl.getUniformLocation(program, name);
}
// WebGL2 needs a vertex array bound to draw, even one with no attributes
const emptyVertexArray = gl.createVertexArray();
gl.useProgram(program);
gl.uniform1i(U.uNz, 1); // the noise cube on texture unit 1 (gl.js)

/** Draws the sky for a camera at `eye`. It draws with depth off, so call it first and draw the world over it. */
function drawSky(eye, aspect, time) {
  const forward = nrm([cam.tx - eye[0], cam.ty - eye[1], cam.tz - eye[2]]);
  const right = nrm(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  const halfHeight = Math.tan(FOV / 2);
  gl.useProgram(program);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);
  gl.disable(gl.BLEND);
  gl.depthMask(false);
  gl.uniform3fv(U.uF, forward);
  gl.uniform3fv(U.uR, right);
  gl.uniform3fv(U.uU, up);
  gl.uniform2f(U.uK, halfHeight * aspect, halfHeight);
  gl.uniform3fv(U.uSun, sky.sun);
  gl.uniform3fv(U.uZen, sky.zenith);
  gl.uniform3fv(U.uHor, sky.horizon);
  gl.uniform3fv(U.uSunC, sky.sunColour);
  gl.uniform1f(U.uT, time);
  gl.uniform1f(U.uCover, sky.cover);
  gl.uniform1f(U.uWind, sky.wind);
  gl.uniform1f(U.uCloudDrop, sky.cloudDrop);
  gl.uniform1f(U.uSunDrop, sky.sunDrop);
  gl.bindVertexArray(emptyVertexArray);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindVertexArray(null);
  gl.depthMask(true);
}

export { sky, updateSky, drawSky };
