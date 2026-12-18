/**
 * Sound for Play Dead: ElevenLabs takes (bought through fal, see
 * assets/sound/SOURCES.md) played through one chain.
 *
 * Each cue is a 3D source placed from its distance and pan (HRTF panner), so
 * the bear is heard from where it stands and the sniff sits at your ear.
 * Takes come from shuffled bags (no take twice in a row) with ±4 % pitch and
 * level. The ambience bus ducks under the bear's close sounds after a short
 * lead. Master volume → glue → limiter → clip at −1 dBFS.
 * Silent when muted or launched with --mute-audio. A fallback procedural air
 * voice remains for fur rustles.
 */

import { ROUND_PHASES, isPulseReadingValid } from '../game/bear-round.mjs';

const BASE = '/assets/sound/';
let bank = null;
let bankLoading = null;

/** Decode every clip once; buffers work in any context (live or offline). */
export function loadSoundBank(base = BASE) {
  if (bank) return Promise.resolve(bank);
  bankLoading ??= (async () => {
    const decoder = new OfflineAudioContext(1, 1, 48000);
    const get = async name => decoder.decodeAudioData(await (await fetch(base + name)).arrayBuffer());
    const sounds = await (await fetch(base + 'sounds.json')).json();
    const out = {};
    await Promise.all(Object.entries(sounds).map(async ([key, { files }]) => {
      out[key] = await Promise.all(files.map(f => get(f + '.ogg')));
    }));
    bank = out;
    return out;
  })();
  return bankLoading;
}
export const soundBank = () => bank;

const dB = v => 10 ** (v / 20);
const ref = { bear: 1.4, eagle: 1.2, near: 0.35, world: 6 };

/**
 * Cue → takes and mix. `db` is the level at the reference distance; `place`
 * is how the source is heard (bear, eagle, near = at the ear, world = far,
 * head = inside the head, no panner); `duck` lowers the ambience under it.
 */
export const CUES = {
  step: { keys: ['bear-step'], db: -3, place: 'bear' },
  crunch: { keys: ['bear-snow-weight'], db: -10, place: 'bear' },
  sniff: { keys: ['bear-sniff'], db: -4, place: 'near', duck: true },
  exhale: { keys: ['bear-breath'], db: -2, place: 'near', duck: true },
  growl: { keys: ['bear-growl-low', 'bear-growl-throat', 'bear-growl-snarl'], db: -3, place: 'bear', duck: true },
  rumble: { keys: ['bear-chest-rumble'], db: 4, place: 'near', duck: true },
  snort: { keys: ['bear-snort', 'bear-huff'], db: -3, place: 'near', duck: true },
  huff: { keys: ['bear-huff', 'bear-snort'], db: -2, place: 'bear', duck: true },
  grunt: { keys: ['bear-grunt-bored'], db: -2, place: 'bear' },
  roar: { keys: ['bear-roar'], db: -2, place: 'near', duck: true },
  claw: { keys: ['bear-claw-swipe'], db: -4.5, place: 'near', duck: true },
  tstep: { keys: ['eagle-step'], db: -8, place: 'eagle' },
  wing: { keys: ['eagle-wing'], db: -4, place: 'eagle' },
  glide: { keys: ['eagle-glide'], db: -4, place: 'eagle' },
  land: { keys: ['eagle-land-snow'], db: -4, place: 'eagle' },
  takeoff: { keys: ['eagle-takeoff'], db: -4, place: 'eagle' },
  ruff: { keys: ['eagle-ruffle'], db: -6, place: 'eagle' },
  scream: { keys: ['eagle-scream'], db: -6, place: 'eagle' },
  peck: { keys: ['eagle-peck'], db: -3, place: 'near', duck: true },
  heart: { keys: ['world-heartbeat'], db: -12, place: 'head' },
  rustle: { keys: ['world-jacket-rustle'], db: -14, place: 'head' },
  branch: { keys: ['world-snow-branch'], db: -6, place: 'world' },
  raven: { keys: ['world-raven'], db: -8, place: 'world' },
};
const LOOPS = { 'world-wind-pines': 0, 'world-river': -5 };
const DUCK = dB(-5);
const DUCK_LEAD = 0.12;

/** Shuffled bag: every take once per round of the bag, never twice in a row. */
export class Bag {
  constructor(n, rand = Math.random) { this.n = n; this.rand = rand; this.left = []; this.last = -1; }
  next() {
    if (!this.left.length) {
      this.left = Array.from({ length: this.n }, (_, i) => i);
      for (let i = this.n - 1; i > 0; i--) {
        const j = Math.floor(this.rand() * (i + 1));
        [this.left[i], this.left[j]] = [this.left[j], this.left[i]];
      }
      if (this.n > 1 && this.left.at(-1) === this.last) this.left.unshift(this.left.pop());
    }
    return (this.last = this.left.pop());
  }
}

// Deterministic world events (snow off branches, far ravens) on the run clock.
function worldSchedule(seconds, seed = 7) {
  let s = seed;
  const rand = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out = [];
  for (let t = 6 + rand() * 6; t < seconds; t += 11 + rand() * 16) {
    const raven = rand() < 0.3;
    const side = rand() * 2 - 1;
    out.push({ at: t, cue: { type: raven ? 'raven' : 'branch', dist: raven ? 40 : 9 + 8 * rand(), pan: side, gain: 0.8 + 0.2 * rand() } });
  }
  return out;
}
const WORLD = worldSchedule(3600);

export class SoundEngine {
  constructor({ muted = false, volume = 1, rand = Math.random } = {}) {
    this.rand = rand;
    this.muted = Boolean(muted);
    this.volume = volume;
    this.ctx = null;
    this.initialized = false;
    this.ambienceOn = false;
    this.bags = {};
    this.lastPhase = null;
    this.beatAccumulator = 0;
    this.sniffTimer = 0;
    this.clock = 0;
    this.worldIndex = 0;
    this.duckSpans = [];
    this.stepSide = 0;
  }

  _ensureContext() {
    if (this.muted) return false;
    if (this.initialized && this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return true;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;
    this._connect(new AudioCtx({ latencyHint: 'interactive' }));
    loadSoundBank().then(() => this._startAmbience(), err => console.warn('[sound] bank', err));
    return true;
  }

  _connect(context) {
    const ctx = (this.ctx = context);
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : this.volume;
    // Glue, then a limiter, then a clip that holds every sample under −1 dBFS.
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -14; glue.ratio.value = 2.5; glue.knee.value = 10;
    glue.attack.value = 0.006; glue.release.value = 0.2;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -4; limit.ratio.value = 20; limit.knee.value = 0;
    limit.attack.value = 0.001; limit.release.value = 0.09;
    // The compressor nodes add their own make-up gain; take it back before the clip.
    const trim = ctx.createGain();
    trim.gain.value = dB(-6.5);
    const clip = ctx.createWaveShaper();
    const curve = new Float32Array(2049);
    const ceiling = dB(-1.05);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / 1024 - 1) * 2;
      curve[i] = ceiling * Math.tanh(x / ceiling);
    }
    clip.curve = curve;
    this.masterGain.connect(glue).connect(limit).connect(trim).connect(clip).connect(ctx.destination);

    this.ambBus = ctx.createGain();
    this.ambDuck = ctx.createGain();
    this.ambBus.connect(this.ambDuck).connect(this.masterGain);
    this.fxBus = ctx.createGain();
    this.fxBus.connect(this.masterGain);

    // Fallback noise for the procedural fur rustle.
    const sr = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, sr * 2, sr);
    const white = this.noise.getChannelData(0);
    let seed = 1;
    for (let i = 0; i < white.length; i++) white[i] = ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    this.initialized = true;
    return true;
  }

  _startAmbience(at = this.ctx.currentTime) {
    if (this.ambienceOn || !bank || !this.ctx) return;
    this.ambienceOn = true;
    for (const [key, db] of Object.entries(LOOPS)) {
      const buffer = bank[key]?.[0];
      if (!buffer) continue;
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0, at);
      g.gain.linearRampToValueAtTime(dB(db), at + 0.5);
      src.connect(g).connect(this.ambBus);
      // Wind and river start at unrelated points, so they never line up the same way.
      src.start(at, key === 'world-river' ? buffer.duration * 0.37 : 0);
    }
  }

  unlockFromGesture() {
    if (!this.muted) this._ensureContext();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.04);
    } else if (!this.muted) {
      this._ensureContext();
    }
  }

  setVolume(volume) {
    this.volume = Math.min(1, Math.max(0, volume));
    if (this.masterGain && !this.muted) this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.04);
  }

  // Lower the ambience after a short lead, keeping the longest of overlapping ducks.
  _duck(at, len) {
    const g = this.ambDuck.gain;
    const span = [at + DUCK_LEAD, at + DUCK_LEAD + len];
    const merged = [];
    for (const s of [...this.duckSpans, span].sort((a, b) => a[0] - b[0])) {
      const last = merged.at(-1);
      if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]);
      else merged.push([...s]);
    }
    this.duckSpans = merged.filter(s => s[1] > at - 2);
    g.cancelScheduledValues(at);
    for (const [a, b] of this.duckSpans) {
      if (b < at) continue;
      if (a >= at) g.setTargetAtTime(DUCK, a, 0.08);
      g.setTargetAtTime(1, b, 0.35);
    }
  }

  _take(type, keys, cue) {
    // Bear steps: left paws draw from one half of the takes, right paws from the other.
    if (type === 'step' && cue.paw != null) {
      const all = bank['bear-step'];
      const half = Math.floor(all.length / 2);
      const side = cue.paw % 2;
      const bag = (this.bags['step' + side] ??= new Bag(half, this.rand));
      return all[side * half + bag.next()];
    }
    const list = keys.flatMap(k => bank[k] || []);
    if (!list.length) return null;
    const bag = (this.bags[type] ??= new Bag(list.length, this.rand));
    return list[bag.next()];
  }

  _place(node, place, cue, at) {
    if (place === 'head') return node;
    const p = this.ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = ref[place];
    p.rolloffFactor = place === 'world' ? 0.6 : 1;
    p.maxDistance = 200;
    const dist = Math.max(0.05, cue.dist ?? (place === 'eagle' ? 1.6 : place === 'near' ? 0.35 : 3));
    const x = Math.max(-1, Math.min(1, cue.pan ?? 0)) * dist;
    const z = -Math.sqrt(Math.max(0, dist * dist - x * x));
    p.positionX.setValueAtTime(x, at);
    p.positionY.setValueAtTime(place === 'near' ? -0.05 : 0, at);
    p.positionZ.setValueAtTime(z, at);
    node.connect(p);
    return p;
  }

  _sample(type, cue, at) {
    const spec = CUES[type];
    const buffer = bank && this._take(type, spec.keys, cue);
    if (!buffer) return;
    const jitter = () => 1 + (this.rand() * 2 - 1) * 0.04;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = jitter() * (cue.rate ?? 1);
    let gain = dB(spec.db) * (cue.gain ?? 1) * jitter();
    // Paw weight: a faster stride lands harder.
    if (type === 'step' && cue.speed != null) gain *= 0.8 + 0.25 * Math.min(1.2, cue.speed);
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g);
    this._place(g, spec.place, cue, at).connect(this.fxBus);
    src.start(at);
    if (spec.duck) this._duck(at, buffer.duration / src.playbackRate.value);
    return src;
  }

  // Filtered air for the bear's fur.
  _air(at, length, attack, from, to, q, volume, pan) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const pitch = 0.93 + 0.14 * this.rand();
    filter.frequency.setValueAtTime(from * pitch, at);
    filter.frequency.exponentialRampToValueAtTime(to * pitch, at + length);
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    const stereo = ctx.createStereoPanner();
    stereo.pan.value = pan;
    src.connect(filter).connect(gain).connect(stereo).connect(this.fxBus);
    src.start(at, this.rand() * (2 - length), length);
  }

  playCue(cue, now = this.ctx.currentTime) {
    let { type } = cue;
    if (type === 'step' && cue.who === 'eagle') type = 'tstep';
    if (type === 'fur') {
      const level = (cue.gain ?? 1) / (1 + Math.max(0, (cue.dist ?? 1) - 0.5) * 0.5);
      this._air(now, cue.len ?? 0.6, (cue.len ?? 0.6) * 0.28, 640, 300, 0.64, 0.3 * level, (cue.pan ?? 0) * 0.76);
      return;
    }
    if (type === 'peck') {
      // Caught by the eagle: the beak on the glass at peckTime, and the
      // attack clip's own downstrokes.
      this._sample('peck', { dist: 0.3 }, now + (cue.at ?? 0.3));
      for (const at of cue.wings ?? [0]) this._sample('wing', { gain: 1.2, dist: 0.8, pan: -0.3 }, now + at);
      return;
    }
    if (type === 'roar') {
      this._sample('roar', { dist: 0.6 }, now);
      return;
    }
    if (!CUES[type]) return;
    this._sample(type, cue, now);
  }

  // World events between two run times.
  _world(t0, t1, offset) {
    while (this.worldIndex < WORLD.length && WORLD[this.worldIndex].at < t1) {
      const { at, cue } = WORLD[this.worldIndex++];
      if (at >= t0) this.playCue(cue, offset + at);
    }
  }

  play(cues) {
    if (this.muted || !this.initialized) return;
    for (const cue of cues) this.playCue(cue);
  }

  update(dtSec, snapshot, cues) {
    if (this.muted || !snapshot || !this.initialized) return;
    const t0 = this.clock;
    this.clock += dtSec;
    if (bank) this._world(t0, this.clock, this.ctx.currentTime - this.clock);
    if (cues) {
      for (const cue of cues) this.playCue(cue);
      return;
    }
    // The felt fallback has no rig events.
    const phase = snapshot.phase;
    if (phase !== this.lastPhase) {
      if (phase === ROUND_PHASES.FAIL_OFFENDED) this.playCue({ type: 'huff' });
      this.lastPhase = phase;
    }
    if (snapshot.pausedWeakSignal) return;
    if (phase === ROUND_PHASES.SNIFF_1 || phase === ROUND_PHASES.SNIFF_2) {
      this.sniffTimer -= dtSec;
      if (this.sniffTimer <= 0) {
        this.playCue({ type: 'sniff' });
        this.sniffTimer = 0.85;
      }
    } else {
      this.sniffTimer = 0.2;
    }
    if (phase === ROUND_PHASES.CHEST_LISTEN && isPulseReadingValid(snapshot)) {
      const interval = 60 / snapshot.signal.pulse.bpm;
      this.beatAccumulator += dtSec;
      if (this.beatAccumulator >= interval) {
        this.beatAccumulator %= interval;
        this.playCue({ type: 'heart' });
      }
    } else {
      this.beatAccumulator = 0;
    }
  }

  // The very same sources and chain, routed only to a buffer for QA.
  // `world: false` leaves out the wind, river and world events (a clean stem for QA).
  static async renderOffline(events, duration, sampleRate = 48000, { world = true, rand } = {}) {
    await loadSoundBank();
    const ctx = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
    const engine = new SoundEngine({ rand });
    engine._connect(ctx);
    if (world) {
      engine._startAmbience(0);
      engine._world(0, duration, 0);
    }
    for (const { cue, at } of [...events].sort((a, b) => a.at - b.at)) engine.playCue(cue, at);
    return ctx.startRendering();
  }
}
