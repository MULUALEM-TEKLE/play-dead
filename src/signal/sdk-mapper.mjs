/**
 * Pure mapper from SmartSpectra protobuf Metrics + ValidationStatus events
 * into the unified SignalFrame interface.
 *
 * Kept pure (no native koffi imports) so unit tests can verify SDK decoding,
 * quality gating, breath trace activity, pulse 12 s delay tracking, and face
 * signals without opening a camera.
 */

import {
  BREATH_RATE_WINDOW_SECONDS,
  PULSE_WINDOW_SECONDS,
  VALIDATION_CODE_TO_KEY,
  buildValidationState,
  clamp,
  createEmptySignalFrame,
  evaluateJudgingReadiness,
} from './signal-types.mjs';

const EXPRESSION_TYPE_HAPPY = 5;
const TRACE_WINDOW_SIZE = 45; // ~1.5 s at 30 Hz
const STATUS_DEBOUNCE_MS = 350;

export function tsToNumber(ts) {
  if (ts == null) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'bigint') return Number(ts);
  if (typeof ts.toNumber === 'function') return ts.toNumber();
  return Number(ts) || 0;
}

export class SmartSpectraSignalMapper {
  constructor() {
    this.reset();
  }

  reset() {
    this.sessionStartMs = null;
    this.cameraActive = false;

    // Validation status debounce (per measurement-quality.md tip).
    this.currentValidationKey = 'CAMERA_TUNING';
    this.currentValidationHint = 'Waiting for camera signal.';
    this.pendingValidationKey = null;
    this.pendingValidationHint = '';
    this.pendingSinceMs = 0;

    // Rolling chest trace buffer for fast breath movement / exhale detection.
    this.traceSamples = [];
    this.baselineTraceStd = 0.015;
    this.lastTraceValue = null;
    this.lastBreathRate = null;
    this.lastBreathRateConf = 0;
    this.lastBreathStable = false;

    // Pulse state (12 s rolling average window).
    this.lastPulseBpm = null;
    this.lastPulseConf = 0;
    this.lastPulseStable = false;
    this.lastPulseTrace = null;

    // Face state.
    this.blinkDetected = false;
    this.blinkStable = false;
    this.talkDetected = false;
    this.talkStable = false;
    this.smileScore = 0;
    this.smileDetected = false;
    this.expressionStable = false;
    this.prevNosePoint = null;
    this.stillnessScore = 1;
    this.landmarksStable = false;
  }

  setCameraActive(active, nowMs = Date.now()) {
    this.cameraActive = Boolean(active);
    if (active && this.sessionStartMs === null) {
      this.sessionStartMs = nowMs;
    }
    if (!active) {
      this.sessionStartMs = null;
    }
  }

  onValidationStatus(codeInt, hint = '', nowMs = Date.now()) {
    const key = VALIDATION_CODE_TO_KEY[codeInt] ?? 'SIGNAL_WEAK';
    if (key === this.currentValidationKey) {
      this.pendingValidationKey = null;
      if (hint) this.currentValidationHint = hint;
      return;
    }
    // Immediate transition out of initial wait or on severe issues (no face / motion).
    const immediate =
      this.currentValidationKey === 'CAMERA_TUNING' ||
      codeInt === 1 ||
      codeInt === 12;
    if (immediate) {
      this.currentValidationKey = key;
      this.currentValidationHint = hint || '';
      this.pendingValidationKey = null;
      return;
    }
    if (this.pendingValidationKey !== key) {
      this.pendingValidationKey = key;
      this.pendingValidationHint = hint || '';
      this.pendingSinceMs = nowMs;
    }
  }

  _flushPendingValidation(nowMs) {
    if (this.pendingValidationKey && nowMs - this.pendingSinceMs >= STATUS_DEBOUNCE_MS) {
      this.currentValidationKey = this.pendingValidationKey;
      this.currentValidationHint = this.pendingValidationHint || '';
      this.pendingValidationKey = null;
    }
  }

  onMetrics(metrics, nowMs = Date.now()) {
    if (!metrics || typeof metrics !== 'object') return;
    if (this.sessionStartMs === null) {
      this.sessionStartMs = nowMs;
    }

    // 1. Breathing rate & real-time upper/lower trace.
    const breathing = metrics.breathing;
    if (breathing) {
      const rateArr = breathing.rate;
      if (Array.isArray(rateArr) && rateArr.length > 0) {
        const latest = rateArr[rateArr.length - 1];
        const conf = clamp(Number(latest.confidence ?? 0), 0, 100);
        this.lastBreathRateConf = conf;
        this.lastBreathStable = Boolean(latest.stable);
        if (conf > 0 && Number.isFinite(latest.value) && latest.value > 0) {
          this.lastBreathRate = Number(latest.value);
        }
      }

      const traceArr =
        Array.isArray(breathing.upperTrace) && breathing.upperTrace.length > 0
          ? breathing.upperTrace
          : breathing.lowerTrace;

      if (Array.isArray(traceArr) && traceArr.length > 0) {
        for (const sample of traceArr) {
          if (!Number.isFinite(sample.value)) continue;
          const tsUs = tsToNumber(sample.timestamp);
          this.traceSamples.push({
            value: Number(sample.value),
            stable: Boolean(sample.stable),
            tsMs: tsUs > 0 ? tsUs / 1000 : nowMs,
          });
          if (this.traceSamples.length > TRACE_WINDOW_SIZE) {
            this.traceSamples.shift();
          }
          this.lastTraceValue = Number(sample.value);
        }
      }
    }

    // 2. Cardio: pulse rate (12 s rolling average) & arterial pressure waveform.
    const cardio = metrics.cardio;
    if (cardio) {
      const pulseArr = cardio.pulseRate;
      if (Array.isArray(pulseArr) && pulseArr.length > 0) {
        const latest = pulseArr[pulseArr.length - 1];
        const conf = clamp(Number(latest.confidence ?? 0), 0, 100);
        this.lastPulseConf = conf;
        this.lastPulseStable = Boolean(latest.stable);
        // Never invent a pulse before confidence > 0.
        if (conf > 0 && Number.isFinite(latest.value) && latest.value >= 30 && latest.value <= 200) {
          this.lastPulseBpm = Number(latest.value);
        }
      }

      const apArr = cardio.arterialPressureTrace;
      if (Array.isArray(apArr) && apArr.length > 0) {
        const latest = apArr[apArr.length - 1];
        if (Number.isFinite(latest.value)) {
          this.lastPulseTrace = Number(latest.value);
        }
      }
    }

    // 3. Face: blinking, talking, expressions (smile = HAPPY), landmarks stillness.
    const face = metrics.face;
    if (face) {
      if (Array.isArray(face.blinking) && face.blinking.length > 0) {
        const latest = face.blinking[face.blinking.length - 1];
        this.blinkDetected = Boolean(latest.detected);
        this.blinkStable = Boolean(latest.stable);
      }

      if (Array.isArray(face.talking) && face.talking.length > 0) {
        const latest = face.talking[face.talking.length - 1];
        this.talkDetected = Boolean(latest.detected);
        this.talkStable = Boolean(latest.stable);
      }

      if (Array.isArray(face.expression) && face.expression.length > 0) {
        const latest = face.expression[face.expression.length - 1];
        this.expressionStable = Boolean(latest.stable);
        const scores = Array.isArray(latest.scores) ? latest.scores : [];
        let happy = 0;
        for (const s of scores) {
          if (s.type === EXPRESSION_TYPE_HAPPY || s.type === 'HAPPY') {
            happy = clamp(Number(s.confidence ?? 0), 0, 100);
          }
        }
        this.smileScore = happy / 100;
        this.smileDetected = happy >= 55;
      }

      if (Array.isArray(face.landmarks) && face.landmarks.length > 0) {
        const latest = face.landmarks[face.landmarks.length - 1];
        this.landmarksStable = Boolean(latest.stable);
        const pts = Array.isArray(latest.value) ? latest.value : [];
        // Landmark 1 is nose tip in MediaPipe 478 mesh; fall back to index 0.
        const nose = pts[1] ?? pts[0];
        if (nose && Number.isFinite(nose.x) && Number.isFinite(nose.y)) {
          if (!latest.reset && this.prevNosePoint) {
            const dx = nose.x - this.prevNosePoint.x;
            const dy = nose.y - this.prevNosePoint.y;
            const dist = Math.hypot(dx, dy);
            // Smooth stillness score: 1 = very still, 0 = large movement.
            const instantStill = clamp(1 - dist / 14, 0, 1);
            this.stillnessScore = this.stillnessScore * 0.7 + instantStill * 0.3;
          }
          this.prevNosePoint = { x: nose.x, y: nose.y };
        }
      }
    }
  }

  /**
   * Estimate fast breath activity & exhale slope from the rolling chest trace.
   */
  _computeFastBreathState() {
    if (this.traceSamples.length < 6) {
      return { activity: 0, exhaling: false, holding: false, traceQuality: 0 };
    }

    const recent = this.traceSamples.slice(-18);
    let mean = 0;
    for (const s of recent) mean += s.value;
    mean /= recent.length;

    let variance = 0;
    for (const s of recent) {
      const d = s.value - mean;
      variance += d * d;
    }
    const std = Math.sqrt(variance / recent.length);

    // Track rolling normal amplitude slowly so different clothing/distances normalize cleanly.
    if (std > 0.005) {
      this.baselineTraceStd = this.baselineTraceStd * 0.985 + Math.max(std, 0.015) * 0.015;
    }

    const slopeWindow = recent.slice(-6);
    const slope = slopeWindow[slopeWindow.length - 1].value - slopeWindow[0].value;
    const normActivity = clamp(std / Math.max(this.baselineTraceStd * 1.4, 0.02), 0, 1);
    const exhaling = slope < -Math.max(this.baselineTraceStd * 0.35, 0.01) && normActivity > 0.28;
    const holding = normActivity < 0.2;

    // Trace arrives fast even before the 30 s breathing rate window completes.
    const stableRatio = recent.filter((s) => s.stable).length / recent.length;
    const traceQuality = this.currentValidationKey === 'OK'
      ? Math.round(clamp(Math.max(this.lastBreathRateConf, 55 + stableRatio * 35), 0, 100))
      : Math.round(clamp(this.lastBreathRateConf * 0.4, 0, 35));

    return { activity: normActivity, exhaling, holding, traceQuality };
  }

  getFrame(nowMs = Date.now()) {
    this._flushPendingValidation(nowMs);
    const frame = createEmptySignalFrame('sdk', nowMs);
    frame.cameraActive = this.cameraActive;
    frame.validation = buildValidationState(this.currentValidationKey, this.currentValidationHint);

    const elapsedSec = this.sessionStartMs !== null ? Math.max(0, (nowMs - this.sessionStartMs) / 1000) : 0;

    // Breathing
    const fastBreath = this._computeFastBreathState();
    const breathQuality =
      this.lastBreathRateConf > 0 ? Math.round(this.lastBreathRateConf) : fastBreath.traceQuality;

    frame.breath = {
      rateBpm: this.lastBreathRate !== null ? Math.round(this.lastBreathRate * 10) / 10 : null,
      traceValue: this.lastTraceValue,
      activity: fastBreath.activity,
      exhaling: fastBreath.exhaling,
      holding: fastBreath.holding,
      quality: frame.validation.ok ? breathQuality : Math.min(breathQuality, 25),
      stable: this.lastBreathStable || (frame.validation.ok && this.traceSamples.length >= 12),
      warmupProgress: clamp(elapsedSec / BREATH_RATE_WINDOW_SECONDS, 0, 1),
    };

    // Pulse (12 s average — never invent a value before SDK produces one).
    const pulseQuality = Math.round(this.lastPulseConf);
    frame.pulse = {
      bpm: this.lastPulseBpm !== null ? Math.round(this.lastPulseBpm) : null,
      traceValue: this.lastPulseTrace,
      quality: frame.validation.ok ? pulseQuality : Math.min(pulseQuality, 25),
      stable: this.lastPulseStable && pulseQuality >= 40,
      delaySeconds: PULSE_WINDOW_SECONDS,
      warmupProgress: clamp(elapsedSec / PULSE_WINDOW_SECONDS, 0, 1),
    };

    // Face
    const faceBaseQuality = frame.validation.ok
      ? this.landmarksStable || this.expressionStable || this.blinkStable
        ? 85
        : 65
      : 15;

    frame.face = {
      blink: {
        detected: this.blinkDetected,
        quality: this.blinkStable ? 88 : faceBaseQuality,
        stable: this.blinkStable,
      },
      smile: {
        detected: this.smileDetected,
        score: this.smileScore,
        quality: this.expressionStable ? 88 : faceBaseQuality,
        stable: this.expressionStable,
      },
      talk: {
        detected: this.talkDetected,
        quality: this.talkStable ? 88 : faceBaseQuality,
        stable: this.talkStable,
      },
      stillness: {
        score: frame.validation.stillnessOk ? this.stillnessScore : 0.2,
        quality: faceBaseQuality,
        stable: frame.validation.stillnessOk && this.landmarksStable,
      },
    };

    const readiness = evaluateJudgingReadiness(frame);
    frame.overallQuality = readiness.overallQuality;
    frame.judgingReady = readiness.judgingReady;
    return frame;
  }
}
