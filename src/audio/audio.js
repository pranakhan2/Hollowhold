// Sound. Background music loops from config/audio.json's file. Effects are synthesised with Web Audio (no audio
// files), placed by distance and screen side, and capped so a busy crew at 4x doesn't turn into noise. Ambience
// follows the view: wind on high ground, birds near forest, drips when the cut level is underground. Settings are
// in config/audio.json; the player's volumes are kept on the device.
import { CFG } from '../config.js';
import { W, cut } from '../game/state.js';
import { cam, camDir, eyeOf } from '../render/camera.js';
import { events } from '../sim/events.js';
import { $ } from '../ui/dom.js';
import { clamp, cross, nrm } from '../util/math.js';
import { BRICK, COAL, GOLD, IRON, STONE, WOOD } from '../world/blocks.js';
import { placeSound } from './space.js';

const SETTINGS = CFG.audio;
const VOLUME_STORAGE_KEY = 'hollowhold.audio';
// Blocks that ring when struck; the rest thud.
const HARD_BLOCKS = new Set([STONE, COAL, IRON, GOLD, BRICK]);

// All of these are made on the first tap (see unlock).
let context = null;
let effectsOut; // gain node all effects go through
let ambienceOut; // gain node all ambience goes through
let noiseBuffer; // two seconds of white noise, the raw material of most effects
let music = null; // the <audio> element playing the track
let musicGain = null;
let windLevel; // gain node of the wind loop, raised on high ground

// Ambience timers (seconds until the next check, bird call or drip) and what the view was last judged to be.
let secondsToAmbienceCheck = 0;
let secondsToBird = 3;
let secondsToDrip = 2;
let forestAmount = 0; // 0 to 1: how many trees are around the focus point
let underground = false;

const lastPlayed = {}; // effect type -> audio time it last started
const playing = {}; // effect type -> end times of its voices still sounding

/** The player's volumes, 0 to 100. */
const volume = { music: SETTINGS.musicVolume, effects: SETTINGS.effectsVolume, ambience: SETTINGS.ambienceVolume };
try {
  Object.assign(volume, JSON.parse(localStorage.getItem(VOLUME_STORAGE_KEY) || '{}'));
} catch {
  // storage unavailable or corrupt: keep the defaults
}

/** Browsers only allow sound after the player touches the page, so this runs on every tap or key until it starts. */
function unlock() {
  if (context) {
    if (context.state === 'suspended' && !document.hidden) context.resume();
    playMusic();
    return;
  }
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return;
  context = new AudioContextClass();
  effectsOut = context.createGain();
  ambienceOut = context.createGain();
  effectsOut.connect(context.destination);
  ambienceOut.connect(context.destination);
  applyVolume();
  noiseBuffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const samples = noiseBuffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
  startWind();
  startMusic();
}

/**
 * The track is fetched whole (so the service worker can cache it for offline play) and looped through a media
 * element, which streams the decoding instead of holding minutes of raw audio in a phone's memory. Phones only
 * start it from a tap, so playMusic() runs again on every tap until it is playing.
 */
function startMusic() {
  if (music || !SETTINGS.music) return;
  music = new Audio();
  music.loop = true;
  musicGain = context.createGain();
  context.createMediaElementSource(music).connect(musicGain);
  musicGain.connect(context.destination);
  applyVolume();
  fetch(encodeURI(SETTINGS.music))
    .then((response) => {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.blob();
    })
    .then((blob) => {
      music.src = URL.createObjectURL(blob);
      playMusic();
    })
    .catch((error) => console.warn('No music:', error.message));
}

function playMusic() {
  if (music && music.src && music.paused && volume.music > 0 && !document.hidden) music.play().catch(() => {});
}

/** Effects and ambience use a squared curve, which suits fine control at low volumes. */
const curvedLevel = (percent) => (percent / 100) ** 2;

function applyVolume() {
  if (!context) return;
  effectsOut.gain.value = curvedLevel(volume.effects);
  ambienceOut.gain.value = curvedLevel(volume.ambience);
  if (musicGain) {
    // music is linear: 25 is a quarter of full volume
    musicGain.gain.value = volume.music / 100;
    if (volume.music > 0) playMusic();
    else music.pause();
  }
}

/** Sets the volume of 'music', 'effects' or 'ambience' (0 to 100) and remembers it on the device. */
function setVolume(kind, percent) {
  volume[kind] = percent;
  try {
    localStorage.setItem(VOLUME_STORAGE_KEY, JSON.stringify(volume));
  } catch {
    // not remembered; it still applies now
  }
  applyVolume();
}

// ---- Building blocks: an envelope, a burst of filtered noise, and a tone sliding from one pitch to another ----

/** A gain node into `out` that rises to `peak` over `attack` seconds from time `start`, then dies away over `decay`. */
function envelope(out, start, peak, attack, decay) {
  const gain = context.createGain();
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(peak, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + attack + decay);
  gain.connect(out);
  return gain;
}

/** Noise through a filter of `filterType` at `frequency` with resonance `q`, shaped by an envelope. */
function burst(out, start, filterType, frequency, q, peak, attack, decay) {
  const source = context.createBufferSource();
  const filter = context.createBiquadFilter();
  source.buffer = noiseBuffer;
  filter.type = filterType;
  filter.frequency.value = frequency;
  filter.Q.value = q;
  source.connect(filter);
  filter.connect(envelope(out, start, peak, attack, decay));
  // a random stretch of the noise, so repeats don't sound identical
  source.start(start, Math.random() * 1.5, attack + decay + 0.05);
}

/** An oscillator gliding from `fromHz` to `toHz`, optionally through a band-pass filter [frequency, q]. */
function tone(out, start, wave, fromHz, toHz, peak, attack, decay, bandPass) {
  const oscillator = context.createOscillator();
  oscillator.type = wave;
  oscillator.frequency.setValueAtTime(fromHz, start);
  oscillator.frequency.exponentialRampToValueAtTime(toHz, start + attack + decay);
  let last = oscillator;
  if (bandPass) {
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = bandPass[0];
    filter.Q.value = bandPass[1];
    oscillator.connect(filter);
    last = filter;
  }
  last.connect(envelope(out, start, peak, attack, decay));
  oscillator.start(start);
  oscillator.stop(start + attack + decay + 0.05);
}

// One recipe per event type (sim/events.js emit). Each plays into `out` at time `start` and returns how long it
// lasts; `pitch` is a small random pitch factor and `kind` the block id or item type involved.
const RECIPES = {
  dig(out, start, pitch, kind) {
    if (HARD_BLOCKS.has(kind)) {
      // a pick on rock: a bright ring and a knock
      burst(out, start, 'bandpass', 2600 * pitch, 1.2, 0.6, 0.002, 0.05);
      tone(out, start, 'triangle', 2300 * pitch, 2100 * pitch, 0.22, 0.002, 0.09);
      tone(out, start, 'sine', 180 * pitch, 120, 0.3, 0.002, 0.05);
    } else {
      // a spade in soil: a dull thud
      burst(out, start, 'lowpass', 900 * pitch, 0.7, 0.8, 0.004, 0.09);
      tone(out, start, 'sine', 140 * pitch, 90, 0.25, 0.003, 0.06);
    }
    return 0.15;
  },
  break(out, start, pitch, kind) {
    if (HARD_BLOCKS.has(kind)) {
      // rock giving way, with a few chips flying
      burst(out, start, 'lowpass', 1400 * pitch, 0.7, 0.7, 0.005, 0.28);
      for (const delay of [0.03, 0.07, 0.12]) burst(out, start + delay, 'bandpass', 3000 * pitch, 2, 0.2, 0.002, 0.03);
    } else {
      burst(out, start, 'lowpass', 600 * pitch, 0.7, 0.8, 0.01, 0.22);
    }
    return 0.35;
  },
  chop(out, start, pitch) {
    tone(out, start, 'sine', 200 * pitch, 110, 0.7, 0.002, 0.09);
    burst(out, start, 'bandpass', 800 * pitch, 2, 0.5, 0.002, 0.04);
    burst(out, start, 'highpass', 3000, 0.7, 0.15, 0.001, 0.02);
    return 0.12;
  },
  creak(out, start, pitch) {
    tone(out, start, 'sawtooth', 110 * pitch, 80, 0.25, 0.1, 0.6, [600 * pitch, 6]);
    return 0.75;
  },
  fall(out, start, pitch) {
    tone(out, start, 'sine', 75 * pitch, 38, 1, 0.005, 0.45);
    burst(out, start, 'lowpass', 260, 0.7, 0.7, 0.01, 0.6);
    burst(out, start, 'highpass', 3000, 0.7, 0.25, 0.02, 0.5); // leaves rustling
    return 0.7;
  },
  forage(out, start, pitch) {
    burst(out, start, 'highpass', 2800 * pitch, 0.7, 0.35, 0.03, 0.18);
    burst(out, start + 0.12, 'highpass', 3200 * pitch, 0.7, 0.25, 0.03, 0.15);
    return 0.35;
  },
  drop(out, start, pitch, kind) {
    if (kind === 'logs') {
      tone(out, start, 'sine', 120 * pitch, 70, 0.7, 0.003, 0.12);
      burst(out, start, 'lowpass', 500, 0.7, 0.4, 0.003, 0.1);
    } else if (kind === 'berries') {
      burst(out, start, 'lowpass', 1500 * pitch, 0.7, 0.3, 0.005, 0.08);
    } else {
      tone(out, start, 'sine', 340 * pitch, 200, 0.35, 0.002, 0.05);
      burst(out, start, 'bandpass', 1800 * pitch, 1.5, 0.4, 0.002, 0.04);
    }
    return 0.15;
  },
  knock(out, start, pitch, kind) {
    if (kind === WOOD) {
      // a mallet tapping a plank into place
      tone(out, start, 'sine', 420 * pitch, 260, 0.45, 0.002, 0.07);
      burst(out, start, 'bandpass', 1200 * pitch, 2, 0.35, 0.002, 0.04);
    } else {
      // a stone tapped into its bed: a short click on rock
      tone(out, start, 'triangle', 1500 * pitch, 1300, 0.18, 0.002, 0.05);
      burst(out, start, 'bandpass', 2200 * pitch, 1.5, 0.4, 0.002, 0.03);
    }
    return 0.1;
  },
  build(out, start, pitch, kind) {
    // the block settling into place: a low thump, wooden or stony
    tone(out, start, 'sine', (kind === WOOD ? 150 : 110) * pitch, 60, 0.8, 0.004, 0.16);
    burst(out, start, 'lowpass', (kind === WOOD ? 700 : 1100) * pitch, 0.7, 0.55, 0.004, 0.14);
    return 0.22;
  },
};

/** The number of voices of all effects still sounding. */
const voicesPlaying = () => Object.values(playing).reduce((total, endTimes) => total + endTimes.length, 0);

/**
 * Plays one event, unless it is too soon after the last of its kind, too many are sounding (of its kind or in all),
 * or it is too far away to hear.
 */
function play(event, eye, right) {
  const effect = SETTINGS.effects[event.type];
  const recipe = RECIPES[event.type];
  if (!effect || !recipe) return;
  const now = context.currentTime;
  if (now - (lastPlayed[event.type] ?? -9) < effect.cooldown) return;
  for (const type in playing) playing[type] = playing[type].filter((endTime) => endTime > now);
  if (!playing[event.type]) playing[event.type] = [];
  const voices = playing[event.type];
  if (voices.length >= effect.maxVoices) return;
  if (voicesPlaying() >= SETTINGS.maxVoices) return;
  const { gain, pan } = placeSound(eye, right, [event.x, event.y, event.z], SETTINGS.hearingDistance);
  if (gain * effect.volume < 0.02) return;

  lastPlayed[event.type] = now;
  const level = context.createGain();
  const panner = context.createStereoPanner();
  level.gain.value = gain * effect.volume;
  panner.pan.value = pan;
  level.connect(panner);
  panner.connect(effectsOut);
  const pitch = 1 + (Math.random() * 2 - 1) * SETTINGS.pitchVariation;
  const duration = recipe(level, now + 0.005, pitch, event.kind);
  voices.push(now + duration);
  setTimeout(() => panner.disconnect(), (duration + 0.3) * 1000);
}

// ---- Ambience ----

/** A looping, low-passed noise whose pitch drifts and which gusts, faded in and out by windLevel. */
function startWind() {
  const source = context.createBufferSource();
  const lowPass = context.createBiquadFilter();
  const gusts = context.createGain();
  const pitchDrift = context.createOscillator();
  const pitchDepth = context.createGain();
  const gustRate = context.createOscillator();
  const gustDepth = context.createGain();
  source.buffer = noiseBuffer;
  source.loop = true;
  lowPass.type = 'lowpass';
  lowPass.frequency.value = 380;
  lowPass.Q.value = 0.6;
  // the wind's pitch drifts slowly
  pitchDrift.frequency.value = 0.06;
  pitchDepth.gain.value = 220;
  pitchDrift.connect(pitchDepth);
  pitchDepth.connect(lowPass.frequency);
  // and it gusts
  gusts.gain.value = 0.75;
  gustRate.frequency.value = 0.11;
  gustDepth.gain.value = 0.25;
  gustRate.connect(gustDepth);
  gustDepth.connect(gusts.gain);
  windLevel = context.createGain();
  windLevel.gain.value = 0;
  source.connect(lowPass);
  lowPass.connect(gusts);
  gusts.connect(windLevel);
  windLevel.connect(ambienceOut);
  source.start();
  pitchDrift.start();
  gustRate.start();
}

/** A bird call: two to four quick notes, all rising or all falling, somewhere to the left or right. */
function chirp(start, peak) {
  const panner = context.createStereoPanner();
  panner.pan.value = Math.random() * 1.2 - 0.6;
  panner.connect(ambienceOut);
  const notes = 2 + ((Math.random() * 3) | 0);
  const frequency = 2800 + Math.random() * 1400;
  const rising = Math.random() < 0.5;
  for (let i = 0; i < notes; i++) {
    tone(panner, start + i * 0.1, 'sine', frequency * (rising ? 1 : 1.25), frequency * (rising ? 1.25 : 1), peak, 0.01, 0.06);
  }
  setTimeout(() => panner.disconnect(), (notes * 0.1 + 0.4) * 1000);
}

/** A water drip echoing underground. */
function drip(start, peak) {
  const panner = context.createStereoPanner();
  panner.pan.value = Math.random() * 1.4 - 0.7;
  panner.connect(ambienceOut);
  tone(panner, start, 'sine', 1300 + Math.random() * 500, 2300, peak, 0.004, 0.12);
  setTimeout(() => panner.disconnect(), 600);
}

/** Adjusts the wind and schedules birds and drips for what the camera is looking at. */
function ambience(dt) {
  if (!W) return;
  const N = W.N;
  const x = clamp(Math.floor(cam.tx), 0, N - 1);
  const z = clamp(Math.floor(cam.tz), 0, N - 1);
  const ground = W.hm[x + N * z];
  secondsToAmbienceCheck -= dt;
  if (secondsToAmbienceCheck < 0) {
    // once a second: count the trees nearby, and whether the cut level is below the ground here
    secondsToAmbienceCheck = 1;
    let nearbyTrees = 0;
    for (const tree of W.trees) {
      if (!tree.gone && Math.abs(tree.x - cam.tx) < 16 && Math.abs(tree.z - cam.tz) < 16) nearbyTrees++;
    }
    forestAmount = Math.min(1, nearbyTrees / 25);
    underground = cut < ground - 1;
  }
  const height = clamp((ground - W.sea) / 30, 0, 1);
  const now = context.currentTime;
  const levels = SETTINGS.ambience;
  windLevel.gain.setTargetAtTime(levels.wind * (underground ? 0.15 : 0.5 + 0.5 * height), now, 1.5);
  secondsToBird -= dt;
  if (secondsToBird < 0) {
    secondsToBird = 1.5 + (Math.random() * 6) / (0.2 + forestAmount); // more often in forest
    if (!underground && forestAmount > 0.1) chirp(now, levels.birds * forestAmount * 0.3);
  }
  secondsToDrip -= dt;
  if (secondsToDrip < 0) {
    secondsToDrip = 1.5 + Math.random() * 3.5;
    if (underground) drip(now, levels.drips * 0.3);
  }
}

/** Called every frame: always empties the event queue, but plays it only while sound is running. */
function audioFrame(dt) {
  const pending = events.splice(0);
  if (!context || context.state !== 'running') return;
  const toCamera = camDir();
  const right = nrm(cross([-toCamera[0], -toCamera[1], -toCamera[2]], [0, 1, 0]));
  const eye = eyeOf();
  for (const event of pending) play(event, eye, right);
  ambience(dt);
}

function initAudio() {
  for (const eventName of ['pointerdown', 'pointerup', 'touchend', 'keydown']) addEventListener(eventName, unlock, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!context) return;
    if (document.hidden) {
      context.suspend();
      music?.pause();
    } else {
      context.resume();
      playMusic();
    }
  });
  // the volume sliders in the View sheet
  for (const [kind, id] of [['music', 'mus'], ['effects', 'sfx'], ['ambience', 'amb']]) {
    const slider = $(id);
    const showValue = () => {
      $('v-' + id).textContent = slider.value;
    };
    slider.value = volume[kind];
    showValue();
    slider.addEventListener('input', () => {
      showValue();
      setVolume(kind, +slider.value);
    });
  }
}

export { initAudio, audioFrame, setVolume };
