/**
 * Procedural Web Audio sound engine for Play Dead.
 *
 * Synthesizes winter wind, bear sniffs, the player's real/simulated heartbeat,
 * and an offended bear huff — 100% own procedural audio (zero external files).
 * Respects mute flag cleanly (always silent when muted or launched with --mute-audio).
 */

import { ROUND_PHASES, isPulseReadingValid } from '../game/bear-round.mjs';

export class SoundEngine {
  constructor({ muted = false } = {}) {
    this.muted = Boolean(muted);
    this.ctx = null;
    this.masterGain = null;
    this.windGain = null;
    this.initialized = false;

    this.lastPhase = null;
    this.beatAccumulator = 0;
    this.sniffTimer = 0;
  }

  _ensureContext() {
    if (this.muted) return false;
    if (this.initialized && this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return true;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    this._connect(new AudioCtx());
    return true;
  }

  _connect(context) {
    this.ctx = context;
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 1.45;
    this.masterGain.connect(this.ctx.destination);

    // Soft winter wind noise loop
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 11;
    this.noise = this.ctx.createBuffer(1, sampleRate * 2, sampleRate);
    const whiteNoise = this.noise.getChannelData(0);
    for (let i = 0; i < whiteNoise.length; i++) whiteNoise[i] = Math.random() * 2 - 1;
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.95 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2) * 0.45;
    }

    // Close the loop without a step in the waveform.
    for (let i = 0; i < 1024; i++) data[length - 1024 + i] += (data[0] - data[length - 1]) * i / 1024;
    const windSource = this.ctx.createBufferSource();
    windSource.buffer = buffer;
    windSource.loop = true;

    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 1.6;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.32;
    const gust = this.ctx.createOscillator();
    gust.frequency.value = 0.123;
    const depth = this.ctx.createGain();
    depth.gain.value = 0.055;
    gust.connect(depth).connect(this.windGain.gain);
    gust.start();

    windSource.connect(windFilter);
    windFilter.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSource.start();

    this.initialized = true;
    return true;
  }

  unlockFromGesture() {
    if (!this.muted) {
      this._ensureContext();
    }
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1.45, this.ctx.currentTime, 0.04);
    } else if (!this.muted) {
      this._ensureContext();
    }
  }

  _growl(now, length) {
    const osc = this.ctx.createOscillator();
    const lfo = this.ctx.createOscillator();
    const depth = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(74, now + length);
    lfo.frequency.value = 23;
    depth.gain.value = 16;
    lfo.connect(depth).connect(osc.frequency);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, now);
    filter.frequency.exponentialRampToValueAtTime(260, now + length);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.34, now + 0.06);
    gain.gain.exponentialRampToValueAtTime(0.001, now + length);
    osc.connect(filter).connect(gain).connect(this.masterGain);
    osc.start(now); lfo.start(now);
    osc.stop(now + length + 0.02); lfo.stop(now + length + 0.02);
  }

  _playHeartbeat(now, level = 1) {

    const playThump = (offsetSec, freqStart, peakGain) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqStart, now + offsetSec);
      osc.frequency.exponentialRampToValueAtTime(34, now + offsetSec + 0.13);

      gain.gain.setValueAtTime(0.001, now + offsetSec);
      gain.gain.linearRampToValueAtTime(peakGain, now + offsetSec + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offsetSec + 0.17);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + offsetSec);
      osc.stop(now + offsetSec + 0.19);
    };

    // Classic muffled "lub-dub"
    playThump(0, 74, 0.42 * level);
    playThump(0.18, 62, 0.28 * level);
  }

  // Filtered air, with a fresh offset and pitch for each paw or intake.
  _air(at, length, attack, from, to, q, volume, pan) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const pitch = 0.93 + 0.14 * Math.random();
    filter.frequency.setValueAtTime(from * pitch, at);
    filter.frequency.exponentialRampToValueAtTime(to * pitch, at + length);
    filter.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(volume, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    const stereo = ctx.createStereoPanner();
    stereo.pan.value = pan;
    src.connect(filter).connect(gain).connect(stereo).connect(this.masterGain);
    src.start(at, Math.random() * (2 - length), length);
  }

  _playOffendedHuff(now) {
    // Comedic offended "hmph!" low grunt
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(185, now);
    osc.frequency.exponentialRampToValueAtTime(102, now + 0.26);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  playCue({ type, gain = 1, dist = 0, pan = 0, len = 0.6, at = 0.3 }, now = this.ctx.currentTime) {
    const level = gain / (1 + Math.max(0, dist - 0.5) * 0.24);
    const air = (delay, dur, attack, from, to, q, volume) =>
      this._air(now + delay, dur, attack, from, to, q, volume * level, pan * 0.76);
    switch (type) {
      case 'step':
        // The weight lands first, then the crust breaks and powder settles.
        air(0, 0.29, 0.018, 206, 78, 0.72, 1.0);
        air(0.014, 0.27, 0.04, 2100, 490, 1.1, 0.30);
        air(0.063, 0.27, 0.035, 3400, 1380, 1.9, 0.13);
        break;
      case 'wing':
        air(0, 0.41, 0.10, 680, 130, 0.78, 0.72);
        air(0.06, 0.28, 0.04, 3600, 900, 1.4, 0.18);
        break;
      case 'ruff':
        air(0, 0.52, 0.09, 1800, 430, 0.86, 0.45);
        air(0.25, 0.33, 0.045, 2300, 850, 1.27, 0.21);
        break;
      case 'sniff':
        air(0, 0.22, 0.075, 640, 1630, 1.7, 0.62);
        air(0.014, 0.23, 0.088, 260, 420, 0.97, 0.54);
        break;
      case 'fur': air(0, len, len * 0.28, 640, 300, 0.64, 0.37); break;
      case 'exhale': air(0, 0.64, 0.12, 570, 235, 0.8, 0.52); break;
      case 'heart': this._playHeartbeat(now, gain); break;
      case 'roar':
        // Caught by the bear: a growl into the lens. The swipe follows on the hit.
        this._growl(now, 1.05);
        air(0, 0.9, 0.06, 420, 140, 0.7, 0.9);
        break;
      case 'claw':
        // The paw crosses the lens: a whoosh with a thud.
        air(0, 0.2, 0.01, 160, 60, 0.9, 1.1);
        air(0, 0.24, 0.03, 2600, 700, 1.2, 0.55);
        break;
      case 'peck':
        // Caught by the eagle: wing beat, then two pecks on the glass from peckTime.
        air(0, 0.32, 0.08, 680, 130, 0.78, 0.8);
        for (const [hit, v] of [[at, 1], [at + 0.32, 0.6]]) {
          air(hit, 0.05, 0.002, 5200, 2400, 2.5, 0.9 * v);
          air(hit, 0.12, 0.004, 900, 300, 1.4, 0.7 * v);
          air(hit + 0.02, 0.35, 0.01, 7000, 3000, 3, 0.25 * v);
        }
        break;
      case 'huff':
        this._playOffendedHuff(now);
        air(0, 0.52, 0.054, 810, 320, 0.78, 0.72);
        break;
    }
  }

  play(cues) {
    if (this.muted || !this.initialized) return;
    for (const cue of cues) this.playCue(cue);
  }

  update(dtSec, snapshot, cues) {
    if (this.muted || !snapshot || !this.initialized) return;
    if (cues) {
      for (const cue of cues) this.playCue(cue);
      return;
    }
    // The felt fallback has no rig events.
    const phase = snapshot.phase;
    if (phase !== this.lastPhase) {
      if (phase === ROUND_PHASES.FAIL_OFFENDED) {
        this.playCue({ type: 'huff' });
      }
      this.lastPhase = phase;
    }

    if (snapshot.pausedWeakSignal) return;

    // Periodic close-up bear sniff bursts
    if (phase === ROUND_PHASES.SNIFF_1 || phase === ROUND_PHASES.SNIFF_2) {
      this.sniffTimer -= dtSec;
      if (this.sniffTimer <= 0) {
        this.playCue({ type: 'sniff' });
        this.sniffTimer = 0.85;
      }
    } else {
      this.sniffTimer = 0.2;
    }

    // Real/simulated heartbeat thump when bear listens to your chest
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

  // The very same sources and gain stages, routed only to a file for QA.
  static async renderOffline(events, duration, sampleRate = 48000) {
    const ctx = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
    const engine = new SoundEngine();
    engine._connect(ctx);
    for (const { cue, at } of events) engine.playCue(cue, at);
    return ctx.startRendering();
  }
}
