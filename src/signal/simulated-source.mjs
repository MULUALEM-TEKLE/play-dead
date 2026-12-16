/**
 * Keyboard-driven simulated signal source implementing the exact same
 * SignalFrame interface as the SmartSpectra SDK source.
 *
 * Controls:
 *   Hold Space / H : Hold breath (releasing produces a clear exhale puff)
 *   B              : Blink
 *   S              : Smile
 *   T              : Talk
 *   ArrowUp / ]    : Raise target pulse (+5 bpm, lags through a smooth pulse window)
 *   ArrowDown / [  : Lower target pulse (-5 bpm)
 *   Q              : Toggle weak signal (tests weak-signal judging pause)
 *   M              : Toggle excessive motion (tests start-check stillness warning)
 */

import {
  PULSE_WINDOW_SECONDS,
  buildValidationState,
  clamp,
  evaluateJudgingReadiness,
} from './signal-types.mjs';

export class SimulatedSignalSource {
  constructor(options = {}) {
    this.calmPulseBpm = options.calmPulseBpm ?? 68;
    this.calmBreathRate = options.calmBreathRate ?? 14;
    this.pulseLagSeconds = options.pulseLagSeconds ?? 4.0; // Feels responsive while clearly showing pulse lag
    this.noPulse = Boolean(options.noPulse);
    this.reset();
  }

  reset() {
    this.running = false;
    this.elapsedSec = 0;
    this.breathPhase = 0;

    // Input flags
    this.holdingBreathKey = false;
    this.blinkKey = false;
    this.smileKey = false;
    this.talkKey = false;
    this.weakSignalToggle = false;
    this.motionToggle = false;
    this.chestMissingToggle = false;

    // Short release exhale burst when the player releases breath hold.
    this.releaseExhaleTimer = 0;

    // Smooth pulse delay model: target shifts immediately on ArrowUp/ArrowDown,
    // displayed rolling pulse catches up smoothly (mirrors the real 12 s average lag).
    this.targetPulseBpm = this.calmPulseBpm;
    this.displayedPulseBpm = this.calmPulseBpm;
    this.pulsePhase = 0;
    this.lastTrace = 0;
  }

  start() {
    this.running = true;
  }

  stop() {
    this.running = false;
  }

  setKeyState(code, isDown) {
    switch (code) {
      case 'Space':
      case 'KeyH': {
        const wasHolding = this.holdingBreathKey;
        this.holdingBreathKey = isDown;
        if (wasHolding && !isDown) {
          // Letting go of breath produces a visible cold-air exhale puff!
          this.releaseExhaleTimer = 1.1;
        }
        return true;
      }
      case 'KeyB':
        this.blinkKey = isDown;
        return true;
      case 'KeyS':
        this.smileKey = isDown;
        return true;
      case 'KeyT':
        this.talkKey = isDown;
        return true;
      case 'ArrowUp':
      case 'BracketRight':
        if (isDown) {
          this.targetPulseBpm = clamp(this.targetPulseBpm + 6, 46, 110);
        }
        return true;
      case 'ArrowDown':
      case 'BracketLeft':
        if (isDown) {
          this.targetPulseBpm = clamp(this.targetPulseBpm - 6, 46, 110);
        }
        return true;
      case 'KeyQ':
        if (isDown) {
          this.weakSignalToggle = !this.weakSignalToggle;
        }
        return true;
      case 'KeyM':
        if (isDown) {
          this.motionToggle = !this.motionToggle;
        }
        return true;
      case 'KeyC':
        if (isDown) {
          this.chestMissingToggle = !this.chestMissingToggle;
        }
        return true;
      default:
        return false;
    }
  }

  setWeakSignal(weak) {
    this.weakSignalToggle = Boolean(weak);
  }

  setChestMissing(missing) {
    this.chestMissingToggle = Boolean(missing);
  }

  setNoPulse(disabled) {
    this.noPulse = Boolean(disabled);
  }

  setTargetPulse(bpm) {
    this.targetPulseBpm = clamp(bpm, 46, 110);
  }

  step(dtSec, nowMs = Date.now()) {
    const dt = clamp(dtSec, 0, 0.25);
    this.elapsedSec += dt;

    if (this.releaseExhaleTimer > 0) {
      this.releaseExhaleTimer = Math.max(0, this.releaseExhaleTimer - dt);
    }

    // Pulse lags smoothly behind target to reflect rolling-window behavior.
    const pulseAlpha = 1 - Math.exp(-dt / Math.max(this.pulseLagSeconds, 0.25));
    this.displayedPulseBpm += (this.targetPulseBpm - this.displayedPulseBpm) * pulseAlpha;

    // Arterial pressure waveform synced to displayed BPM.
    const beatsPerSec = this.displayedPulseBpm / 60;
    this.pulsePhase = (this.pulsePhase + dt * beatsPerSec) % 1;
    const apWave =
      Math.exp(-Math.pow((this.pulsePhase - 0.18) / 0.08, 2)) +
      0.35 * Math.exp(-Math.pow((this.pulsePhase - 0.42) / 0.12, 2));

    // Breath trace: smooth sine wave when breathing; flat when holding Space/H.
    let breathActivity = 0;
    let exhaling = false;
    let traceValue = this.lastTrace;

    if (this.holdingBreathKey) {
      // Gently flatten chest trace toward stillness.
      traceValue = this.lastTrace * Math.exp(-dt * 9);
      breathActivity = Math.min(0.08, Math.abs(traceValue) * 0.15);
      exhaling = false;
    } else {
      const breathsPerSec = this.calmBreathRate / 60;
      this.breathPhase = (this.breathPhase + dt * breathsPerSec * Math.PI * 2) % (Math.PI * 2);
      const nextTrace = Math.sin(this.breathPhase);
      const slope = Math.cos(this.breathPhase);
      traceValue = nextTrace;

      // Normal breathing is visibly active; releasing a hold produces an extra strong exhale.
      if (this.releaseExhaleTimer > 0) {
        breathActivity = 0.85;
        exhaling = true;
      } else {
        breathActivity = 0.58 + 0.28 * Math.abs(slope);
        exhaling = slope < -0.15;
      }
    }
    this.lastTrace = traceValue;

    // Validation & quality.
    let validation;
    if (this.weakSignalToggle) {
      validation = buildValidationState('TOO_DARK', 'Simulated weak signal (press Q to restore).');
    } else if (this.motionToggle) {
      validation = buildValidationState('EXCESSIVE_MOTION', 'Simulated motion (press M to hold still).');
    } else if (this.chestMissingToggle) {
      validation = buildValidationState('CHEST_NOT_VISIBLE', 'Simulated chest out of view (press C to restore).');
    } else {
      validation = buildValidationState('OK', 'Simulated signal steady.');
    }

    const faceOk = !this.weakSignalToggle && !this.motionToggle;
    const breathOk = faceOk && !this.chestMissingToggle;
    const faceQ = faceOk ? 92 : 18;
    const breathQ = breathOk ? 92 : 18;
    const pulseWarmup = this.noPulse ? 0 : clamp(this.elapsedSec / 2.5, 0, 1);
    const hasPulse = !this.noPulse && pulseWarmup >= 0.4;
    const pulseQ = this.noPulse ? 0 : faceOk ? Math.round(40 + pulseWarmup * 54) : 15;

    const frame = {
      source: 'simulated',
      timestampMs: nowMs,
      cameraActive: false,
      validation,
      breath: {
        rateBpm: this.holdingBreathKey ? 0 : this.calmBreathRate,
        rateConfidence: breathOk ? 88 : 15,
        traceValue: Math.round(traceValue * 1000) / 1000,
        activity: Math.round(breathActivity * 1000) / 1000,
        exhaling,
        holding: this.holdingBreathKey,
        quality: breathQ,
        stable: breathOk,
        warmupProgress: clamp(this.elapsedSec / 3.0, 0, 1),
      },
      pulse: {
        bpm: hasPulse ? Math.round(this.displayedPulseBpm) : null,
        rawValue: hasPulse ? Math.round(this.displayedPulseBpm) : null,
        rawConfidence: pulseQ,
        rawStable: !this.noPulse && faceOk && pulseWarmup >= 0.5,
        traceValue: this.noPulse ? null : Math.round(apWave * 1000) / 1000,
        quality: pulseQ,
        stable: !this.noPulse && faceOk && pulseWarmup >= 0.5,
        delaySeconds: PULSE_WINDOW_SECONDS,
        warmupProgress: pulseWarmup,
      },
      face: {
        blink: { detected: this.blinkKey, quality: faceQ, stable: faceOk },
        smile: {
          detected: this.smileKey,
          score: this.smileKey ? 0.92 : 0.04,
          quality: faceQ,
          stable: faceOk,
        },
        talk: { detected: this.talkKey, quality: faceQ, stable: faceOk },
        stillness: {
          score: this.motionToggle ? 0.2 : 0.96,
          quality: faceQ,
          stable: faceOk,
        },
      },
      diagnostics: {
        measuredFps: 30,
        frameWidth: 1280,
        frameHeight: 720,
        framesSentThrough: Math.floor(this.elapsedSec * 30),
        framesDropped: 0,
        metricsPackets: Math.floor(this.elapsedSec * 10),
        groupCounts: {
          breathingRate: Math.floor(this.elapsedSec * 2),
          breathingUpperTrace: Math.floor(this.elapsedSec * 30),
          breathingLowerTrace: 0,
          cardioPulseRate: hasPulse ? Math.floor(this.elapsedSec * 2) : 0,
          cardioPulseRateNonZeroConf: hasPulse ? Math.floor(this.elapsedSec * 2) : 0,
          cardioApTrace: this.noPulse ? 0 : Math.floor(this.elapsedSec * 30),
          cardioApTraceNonZeroConf: this.noPulse ? 0 : Math.floor(this.elapsedSec * 30),
          cardioHrv: 0,
          faceLandmarks: Math.floor(this.elapsedSec * 30),
          faceBlink: Math.floor(this.elapsedSec * 10),
          faceTalk: Math.floor(this.elapsedSec * 10),
          faceExpression: Math.floor(this.elapsedSec * 10),
        },
        lastErrorCode: null,
      },
      overallQuality: 0,
      judgingReady: false,
      breathJudgingReady: false,
      faceJudgingReady: false,
      pulseJudgingReady: false,
    };

    const readiness = evaluateJudgingReadiness(frame);
    frame.overallQuality = readiness.overallQuality;
    frame.judgingReady = readiness.judgingReady;
    frame.breathJudgingReady = readiness.breathJudgingReady;
    frame.faceJudgingReady = readiness.faceJudgingReady;
    frame.pulseJudgingReady = readiness.pulseJudgingReady;
    return frame;
  }
}
