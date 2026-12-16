/**
 * Procedural Web Audio sound engine for Play Dead.
 *
 * Synthesizes winter wind, bear sniffs, the player's real/simulated heartbeat,
 * and an offended bear huff — 100% own procedural audio (zero external files).
 * Respects mute flag cleanly (always silent when muted or launched with --mute-audio).
 */

import { ROUND_PHASES } from '../game/bear-round.mjs';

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

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = 0.45;
    this.masterGain.connect(this.ctx.destination);

    // Soft winter wind noise loop
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 3;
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

    const windSource = this.ctx.createBufferSource();
    windSource.buffer = buffer;
    windSource.loop = true;

    const windFilter = this.ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 340;
    windFilter.Q.value = 1.6;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.08;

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
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.45, this.ctx.currentTime, 0.04);
    } else if (!this.muted) {
      this._ensureContext();
    }
  }

  _playHeartbeat() {
    if (this.muted || !this._ensureContext()) return;
    const now = this.ctx.currentTime;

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
    playThump(0, 74, 0.42);
    playThump(0.18, 62, 0.28);
  }

  _playSniff() {
    if (this.muted || !this._ensureContext()) return;
    const now = this.ctx.currentTime;
    const dur = 0.16;
    const buffer = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * dur), this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / data.length) * Math.PI);
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(920, now);
    filter.frequency.exponentialRampToValueAtTime(1650, now + dur);
    filter.Q.value = 3.2;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now);
  }

  _playOffendedHuff() {
    if (this.muted || !this._ensureContext()) return;
    const now = this.ctx.currentTime;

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

  update(dtSec, snapshot) {
    if (this.muted || !snapshot) return;
    const phase = snapshot.phase;

    if (phase !== this.lastPhase) {
      if (phase === ROUND_PHASES.FAIL_OFFENDED) {
        this._playOffendedHuff();
      }
      this.lastPhase = phase;
    }

    if (snapshot.pausedWeakSignal) return;

    // Periodic close-up bear sniff bursts
    if (phase === ROUND_PHASES.SNIFF_1 || phase === ROUND_PHASES.SNIFF_2) {
      this.sniffTimer -= dtSec;
      if (this.sniffTimer <= 0) {
        this._playSniff();
        this.sniffTimer = 0.85;
      }
    } else {
      this.sniffTimer = 0.2;
    }

    // Real/simulated heartbeat thump when bear listens to your chest
    if (phase === ROUND_PHASES.CHEST_LISTEN || phase === ROUND_PHASES.CHEST_LISTEN_WARN) {
      const bpm = snapshot.signal?.pulse?.bpm ?? snapshot.baseline?.pulseBpm ?? 68;
      const interval = 60 / Math.max(40, Math.min(130, bpm));
      this.beatAccumulator += dtSec;
      if (this.beatAccumulator >= interval) {
        this.beatAccumulator %= interval;
        this._playHeartbeat();
      }
    } else {
      this.beatAccumulator = 0;
    }
  }
}
