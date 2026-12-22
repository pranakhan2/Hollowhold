// The world shader, used by every three.js material that draws lit things: terrain, models, leaves, water and the
// ghost of the terrain above the cut. Uniforms switch between them (uTer terrain, uWater water, uTex leaf texture,
// uGhost the ghost). Flat overlays use three's own basic materials instead (render/overlays.js).
//
// These are sources for THREE.RawShaderMaterial with glslVersion GLSL3: three.js adds the #version line and the
// defines (INSTANCED, see render/scene.js), and fills in modelMatrix, viewMatrix and projectionMatrix itself.
//
// Attributes: position, aC colour (alpha is AO), aN normal (the 4th byte is the leaf flag, terrain material or
// water openness), and for instanced models aI (x, y, z, scale) and aJ (turn, tilt, fall direction, tint).

const VS = `precision highp float;
in vec3 position;
in vec4 aC;
in vec4 aN;
#ifdef INSTANCED
in vec4 aI;
in vec4 aJ;
#endif
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
uniform float uT, uWater;
out vec3 vC, vN, vW, vO, vNo;
out float vAo, vLeaf;

mat3 rotateY(float angle) {
  float c = cos(angle), s = sin(angle);
  return mat3(c, 0., -s, 0., 1., 0., s, 0., c);
}
mat3 rotateX(float angle) {
  float c = cos(angle), s = sin(angle);
  return mat3(1., 0., 0., 0., c, s, 0., -s, c);
}

void main() {
#ifdef INSTANCED
  // turn the model, then tilt it about the axis of its fall direction (a falling tree)
  mat3 rotation = rotateY(aJ.z) * rotateX(aJ.y) * rotateY(-aJ.z) * rotateY(aJ.x);
  vec3 placed = rotation * (position * aI.w) + aI.xyz;
  vec3 normal = rotation * aN.xyz;
  float tint = aJ.w;
#else
  vec3 placed = position;
  vec3 normal = aN.xyz;
  float tint = 1.;
#endif
  vec4 world = modelMatrix * vec4(placed, 1.);
  // water surfaces (the upper half of a water block) bob gently
  if (uWater > .5 && fract(world.y) > .5) {
    world.y += .05 * sin(uT * 1.6 + world.x * .9 + world.z * .7) + .03 * sin(uT * 2.3 - world.z * 1.3);
  }
  vW = world.xyz;
  vC = aC.rgb * tint;
  vAo = aC.a;
  vN = mat3(modelMatrix) * normal;
  vO = position;
  vNo = aN.xyz;
  vLeaf = aN.w;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

const FS = `precision highp float;
precision highp sampler3D;
in vec3 vC, vN, vW, vO, vNo;
in float vAo, vLeaf;
uniform sampler3D uNz;
uniform float uTer, uT;

// Smooth noise from the tileable noise cube, centred on 0.
float noise(vec3 p) { return texture(uNz, p * .03125).r - .5; }

// A steady pseudo-random number from 0 to 1 for a pair of whole numbers (a brick or a board).
float hash(vec2 cell) { return fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453); }

// A face's own 2D coordinates: across and up on a side face, x and z on a top or bottom face.
vec2 faceCoordinates(vec3 p, vec3 normal) {
  if (abs(normal.y) > .5) return p.xz;
  return vec2(abs(normal.x) > .5 ? p.z : p.x, p.y);
}

// Terrain surface detail: smooth noise sampled in world space, so it runs across neighbouring blocks without seams.
// material is the block id the mesher put in the normal's 4th byte (grass and snow sides arrive as dirt and stone).
// All four samples are taken before branching on the material: texture() picks its mip level from screen-space
// derivatives, which are undefined inside branches that differ between neighbouring pixels (two materials meeting).
vec3 surface(float material, vec3 p, vec3 normal, vec3 albedo) {
  float large = noise(p * .8);
  float medium = noise(p * 3.1 + 11.);
  float patches = noise(p * 5.3 + 2.);
  float fine = noise(p * 9.7 + 37.);
  float side = 1. - abs(normal.y);
  float shade = 1.;
  if (material == 1. || material == 11.) {
    // stone and bedrock: blotches, thin dark cracks, and faint layering on the sides
    float crack = 1. - abs(medium * 2.);
    shade = 1. + large * .34 + medium * .2 + fine * .14 - smoothstep(.93, .99, crack) * .16 + side * sin(p.y * 8. + large * 7.) * .03;
    if (material == 11.) shade += large * .2;
  } else if (material == 2.) {
    // dirt: lumpy, with lighter clods
    shade = 1. + large * .3 + medium * .22 + fine * .2 + smoothstep(.2, .3, patches) * .14;
  } else if (material == 3.) {
    // grass: fine tufts, and drier yellowish patches
    shade = 1. + large * .16 + medium * .1 + fine * .34;
    albedo *= mix(vec3(1.), vec3(1.12, 1.06, .78), clamp(large * 2.4, 0., 1.));
  } else if (material == 4.) {
    // sand: soft wind ripples on top, in patches
    float wave = dot(p.xz, vec2(.83, .56)) * 4. + large * 12.;
    float ripple = pow(.5 + .5 * sin(wave), 2.);
    float rippled = smoothstep(-.05, .15, medium);
    shade = 1. + (ripple - .37) * .045 * max(normal.y, 0.) * rippled + medium * .1 + fine * .08;
  } else if (material == 5.) {
    // gravel: pebbly
    shade = .9 + smoothstep(-.06, .06, patches) * .2 + fine * .26 + medium * .1;
  } else if (material == 6.) {
    // snow: almost smooth
    shade = 1. + large * .07 + medium * .05;
  } else if (material >= 8. && material <= 10.) {
    // ores: stone with brighter seams, stronger for iron and gold than coal
    shade = 1. + large * .28 + medium * .2 + smoothstep(.17, .26, patches) * (material == 8. ? .18 : .4);
  } else if (material == 12.) {
    // clay: smooth, with faint bands on the sides
    shade = 1. + large * .12 + fine * .06 + side * sin(p.y * 11. + large * 5.) * .05;
  } else if (material == 13.) {
    // stone bricks: courses a quarter block high, bricks half a block long, every other course offset, mortar between
    vec2 face = faceCoordinates(p, normal);
    float course = floor(face.y * 4.);
    float along = face.x * 2. + mod(course, 2.) * .5;
    float edge = min(min(fract(along), 1. - fract(along)) * .5, min(fract(face.y * 4.), 1. - fract(face.y * 4.)) * .25);
    float mortar = 1. - smoothstep(.01, .022, edge);
    shade = 1. + (hash(vec2(floor(along), course)) - .5) * .18 + large * .14 + fine * .12 - mortar * .32;
  } else if (material == 14.) {
    // wooden planks: boards a quarter block wide with dark seams, butt joints staggered per board, and grain
    vec2 face = faceCoordinates(p, normal);
    float board = floor(face.y * 4.);
    float tone = hash(vec2(board, 7.));
    float across = fract(face.y * 4.);
    float joint = fract(face.x + tone);
    float seam = 1. - smoothstep(.0, .07, min(across, 1. - across)) * smoothstep(.0, .012, min(joint, 1. - joint));
    float grain = sin(face.x * 34. + large * 9. + tone * 20.) * .045;
    shade = 1. + (tone - .5) * .2 + grain + fine * .1 - seam * .3;
  }
  return albedo * clamp(shade, .55, 1.4);
}

uniform vec3 uEye, uSun, uFog, uChar[4];
uniform int uNC;
uniform float uAlpha, uWater, uFogN, uFogF, uFade, uTex, uTexK, uGhost, uCut;
uniform sampler2D uS;
out vec4 outColour;

void main() {
  // Foliage between the camera and a visible person (uChar, up to uNC of them) is thinned out with a dither, so
  // people in a forest stay visible. uFade is the radius of the cleared tube.
  if (uFade > 0.) {
    float keep = 1.;
    for (int i = 0; i < 4; i++) {
      if (i >= uNC) break;
      vec3 toPerson = uChar[i] - uEye;
      float along = clamp(dot(vW - uEye, toPerson) / dot(toPerson, toPerson), 0., 1.);
      if (along < .97) keep = min(keep, smoothstep(uFade * .45, uFade, length(vW - uEye - toPerson * along)));
    }
    float dither = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453);
    if (keep < dither) discard;
  }

  vec3 normal = normalize(vN);
  float sun = max(dot(normal, uSun), 0.);
  float hemisphere = .5 + .5 * normal.y;
  vec3 ambient = mix(vec3(.36, .32, .28), vec3(.62, .70, .82), hemisphere);
  vec3 albedo = vC;
  if (uTer > .5) albedo = surface(floor(vLeaf * 127. + .5), vW - normal * .01, normal, albedo);

  // leaves: a cut-out texture, projected along the model-space axis each face points most along (triplanar)
  if (uTex > .5 && vLeaf > .5) {
    vec3 blend = pow(abs(normalize(vNo)), vec3(4.));
    blend /= blend.x + blend.y + blend.z;
    vec3 q = vO * uTexK;
    vec4 leaves = texture(uS, q.zy) * blend.x + texture(uS, q.xz) * blend.y + texture(uS, q.xy) * blend.z;
    if (leaves.a < .5) discard;
    albedo *= leaves.rgb / max(leaves.a, .5);
  }

  vec3 colour;
  float alpha = uAlpha;
  float eyeDistance = length(vW - uEye);
  if (uWater > .5) {
    // Ripples: two drifting noise layers tilt the normal, which breaks the sky sheen and sun highlight into moving
    // glints; faded with distance so far lakes don't shimmer. Only on the surface (normal up); sides stay flat.
    float onTop = step(.5, normal.y);
    float rippleStrength = onTop * (1. - smoothstep(25., 90., eyeDistance));
    vec3 q = vec3(vW.x, vW.z, uT * .35);
    float ripple1 = noise(q * vec3(4.3, 4.3, 1.) + vec3(uT * .12, uT * .05, 0.));
    float ripple2 = noise(q * vec3(6.1, 6.1, 1.3) + vec3(-uT * .07, uT * .11, 9.));
    normal = normalize(normal + vec3(ripple1 - ripple2, 0., ripple1 + ripple2 - noise(q * 1.3 + 4.)) * .9 * rippleStrength);
    vec3 toEye = normalize(uEye - vW);
    float fresnel = pow(1. - max(dot(toEye, normal), 0.), 3.);
    vec3 water = albedo * (ambient * .8 + vec3(1., .95, .84) * max(dot(normal, uSun), 0.) * .72) * (1. + (ripple1 - ripple2) * .12 * rippleStrength);
    water = mix(water, uFog, fresnel * .32);
    water += vec3(1., .97, .9) * pow(max(dot(reflect(-uSun, normal), toEye), 0.), 60.) * .55;

    // Shore foam: the distance from this spot to the nearest shore side or corner (bits from the mesher, in the AO
    // byte), drawn as a wobbling, lapping edge broken up by noise.
    int shore = int(vAo * 255. + .5);
    vec2 f = fract(vW.xz);
    float toShore = 9.;
    if ((shore & 1) != 0) toShore = min(toShore, 1. - f.x);
    if ((shore & 2) != 0) toShore = min(toShore, f.x);
    if ((shore & 4) != 0) toShore = min(toShore, 1. - f.y);
    if ((shore & 8) != 0) toShore = min(toShore, f.y);
    if ((shore & 16) != 0) toShore = min(toShore, length(1. - f));
    if ((shore & 32) != 0) toShore = min(toShore, length(vec2(f.x, 1. - f.y)));
    if ((shore & 64) != 0) toShore = min(toShore, length(vec2(1. - f.x, f.y)));
    if ((shore & 128) != 0) toShore = min(toShore, length(f));
    // narrow water (little open water around: a one- or two-wide river) gets a thinner band
    float openness = vLeaf * 1.27;
    float breakup = noise(vec3(vW.x * 3.1, vW.z * 3.1, uT * .4));
    float bandWidth = (.2 + breakup * .25 + .06 * sin(uT * 1.4 + vW.x * .7 + vW.z * .5)) * mix(.35, 1., smoothstep(.2, .6, openness));
    float foam = onTop * (1. - smoothstep(bandWidth - .1, bandWidth, toShore)) * smoothstep(-.2, .05, noise(vec3(vW.xz * 5.3, uT * .6) + 7.));
    colour = mix(water, vec3(.93, .96, .97) * (ambient * .55 + sun * .5 + .15), foam * .85);
    alpha = mix(uAlpha, .96, foam);
  } else {
    colour = albedo * (ambient * .8 + vec3(1., .95, .84) * sun * .72) * (.42 + .58 * vAo);
  }
  colour = mix(colour, uFog, smoothstep(uFogN, uFogF, eyeDistance));

  // The ghost of the terrain above the cut: pale, more see-through on top faces and higher up.
  if (uGhost > .5) {
    colour = mix(colour, vec3(.8, .88, .95), .12);
    float sideFacing = 1. - .35 * abs(normalize(vN).y);
    outColour = vec4(colour, uAlpha * sideFacing * (1. - .4 * smoothstep(2., 30., vW.y - uCut)));
    return;
  }
  outColour = vec4(colour, alpha);
}`;

export { VS, FS };
