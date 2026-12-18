// Timestamps are ticks relative to Start Check. The renderer can sample the
// same SDK message on several ticks, but a pulse packet must only count once.
import { buildValidationState, VALIDATION_HINTS } from './signal-types.mjs';

export const SESSION_HZ = 60;
export const MAX_TICKS = 590 * SESSION_HZ;
const number = x => Number.isFinite(x) ? x : null;

function sample(frame, tick) {
  const { pulse, breath, face, validation } = frame;
  const { blink, smile, talk } = face;
  return {
    tick,
    validation: { code: typeof validation.code === 'string' && Object.hasOwn(VALIDATION_HINTS, validation.code)
      ? validation.code : 'SIGNAL_WEAK' },
    pulse: {
      bpm: number(pulse.bpm), quality: number(pulse.quality), stable: !!pulse.stable,
      rawConfidence: number(pulse.rawConfidence), rawStable: pulse.rawStable !== false,
    },
    diagnostics: { groupCounts: { cardioPulseRate: number(frame.diagnostics?.groupCounts?.cardioPulseRate) } },
    breath: {
      rateBpm: number(breath.rateBpm), activity: number(breath.activity),
      // The chest drives the player's eye and jacket. Retain only the
      // bounded displacement the scene uses, with no pulse waveform.
      traceValue: Number.isFinite(breath.traceValue) ? Math.max(-1, Math.min(1, breath.traceValue)) : null,
      exhaling: !!breath.exhaling, holding: !!breath.holding,
      quality: number(breath.quality), stable: !!breath.stable,
    },
    face: {
      blink: { count: number(blink.count), detected: !!blink.detected, quality: number(blink.quality), stable: !!blink.stable },
      smile: { detected: !!smile.detected, score: number(smile.score), quality: number(smile.quality) },
      talk: { detected: !!talk.detected, quality: number(talk.quality) },
    },
    overallQuality: number(frame.overallQuality),
    judgingReady: !!frame.judgingReady,
    pulseJudgingReady: frame.pulseJudgingReady !== false,
    breathJudgingReady: !!(frame.breathJudgingReady ?? frame.judgingReady),
    faceJudgingReady: !!(frame.faceJudgingReady ?? frame.judgingReady),
  };
}

// Project onto the allowlist again at the file boundary. Never spread a raw
// SDK packet, copy a hint, persist a camera frame or include a wall-clock time.
export function cleanSession(data) {
  const { version, hz, ticks, start, breathOnly, samples } = data;
  if (version !== 1 || hz !== SESSION_HZ || !Number.isInteger(ticks) || ticks > MAX_TICKS ||
      !Number.isInteger(start) || start <= 0 || start >= ticks || typeof breathOnly !== 'boolean' ||
      !Array.isArray(samples) || !samples.length || samples.length > ticks || samples[0].tick !== 0)
    throw new Error('Invalid session header');
  let last = -1;
  return { version, hz, ticks, start, breathOnly, samples: samples.map(value => {
    const { tick } = value;
    if (!Number.isInteger(tick) || tick <= last || tick >= ticks) throw new Error('Invalid sample time');
    last = tick;
    return sample(value, tick);
  }) };
}

export class SessionRecorder {
  data = { version: 1, hz: SESSION_HZ, ticks: 0, start: null, breathOnly: false, samples: [] };

  startRound(breathOnly) {
    this.data.start = this.data.ticks;
    this.data.breathOnly = breathOnly;
  }

  capture(frame) {
    const { ticks, samples } = this.data;
    if (ticks >= MAX_TICKS) throw new Error('Recording time limit reached');
    if (this.previous !== frame) samples.push(sample(frame, ticks));
    this.previous = frame;
    this.data.ticks++;
  }
}

export class SessionReplay {
  constructor(data, engine) {
    this.data = cleanSession(data);
    this.engine = engine;
    this.tick = 0;
    this.index = 0;
    engine.beginStartCheck();
  }

  next() {
    const { start, breathOnly, samples, ticks } = this.data;
    if (this.tick === start) {
      if (breathOnly) this.engine.enableBreathOnlyMode();
      if (!this.engine.baseline.ready) throw new Error('Recording has no usable baseline');
      this.engine.startRound();
    }
    if (this.tick >= ticks) throw new Error('Session ended before the verdict');
    if (samples[this.index + 1]?.tick === this.tick) this.index++;
    const frame = samples[this.index];
    return {
      ...frame, validation: buildValidationState(frame.validation.code),
      source: 'replay', cameraActive: false, timestampMs: this.tick++ * 1000 / SESSION_HZ,
    };
  }
}
