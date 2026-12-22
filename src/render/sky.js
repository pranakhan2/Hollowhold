// The sky: a gradient dome, a sun with a soft glow, and drifting clouds, drawn as one full-screen triangle behind
// everything (a three.js mesh with its own shader, first in the draw order and with depth off). `sky` is the single source of the light: the terrain shader takes its sun direction and fogs to its
// horizon colour, so the far terrain melts into the sky.
//
// Future day/night and weather go in updateSky: move sky.sun and blend the colours over the day, raise sky.cover
// for overcast or rain. Everything that draws reads these values every frame.
import { CFG } from '../config.js';
import { cross, nrm } from '../util/math.js';
import { FOV, cam } from './camera.js';
import { ORDER, THREE, noiseTexture, world } from './scene.js';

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

// The mesh is one triangle that covers the screen, its corners given straight in screen space. The vertex shader
// gives each pixel its view direction: forward uF plus right uR and up uU, scaled by the field of view (uK).
// (Sources for THREE.RawShaderMaterial with glslVersion GLSL3, which adds the #version line.)
const VS = `precision highp float;
in vec3 position;
uniform vec3 uF, uR, uU;
uniform vec2 uK;
out vec3 vDirection;
void main() {
  vec2 corner = position.xy;
  vDirection = uF + corner.x * uK.x * uR + corner.y * uK.y * uU;
  gl_Position = vec4(corner, 1., 1.);
}`;

const FS = `precision highp float;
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

const uniforms = {
  uF: { value: [0, 0, -1] },
  uR: { value: [1, 0, 0] },
  uU: { value: [0, 1, 0] },
  uK: { value: [1, 1] },
  uSun: { value: sky.sun },
  uZen: { value: sky.zenith },
  uHor: { value: sky.horizon },
  uSunC: { value: sky.sunColour },
  uT: { value: 0 },
  uCover: { value: sky.cover },
  uWind: { value: sky.wind },
  uCloudDrop: { value: sky.cloudDrop },
  uSunDrop: { value: sky.sunDrop },
  uNz: { value: noiseTexture },
};

const screenTriangle = new THREE.BufferGeometry();
screenTriangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const skyMaterial = new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VS, fragmentShader: FS, uniforms, depthTest: false, depthWrite: false });
const skyMesh = new THREE.Mesh(screenTriangle, skyMaterial);
skyMesh.renderOrder = ORDER.sky;
skyMesh.frustumCulled = false; // its corners are screen positions, not places in the world
skyMesh.matrixAutoUpdate = false;
world.add(skyMesh);

/** Points the sky at what a camera at `eye` sees, and passes on the current light and weather from `sky`. */
function aimSky(eye, aspect, time) {
  const forward = nrm([cam.tx - eye[0], cam.ty - eye[1], cam.tz - eye[2]]);
  const right = nrm(cross(forward, [0, 1, 0]));
  const halfHeight = Math.tan(FOV / 2);
  uniforms.uF.value = forward;
  uniforms.uR.value = right;
  uniforms.uU.value = cross(right, forward);
  uniforms.uK.value = [halfHeight * aspect, halfHeight];
  uniforms.uSun.value = sky.sun;
  uniforms.uZen.value = sky.zenith;
  uniforms.uHor.value = sky.horizon;
  uniforms.uSunC.value = sky.sunColour;
  uniforms.uT.value = time;
  uniforms.uCover.value = sky.cover;
  uniforms.uWind.value = sky.wind;
  uniforms.uCloudDrop.value = sky.cloudDrop;
  uniforms.uSunDrop.value = sky.sunDrop;
}

export { sky, updateSky, aimSky };
