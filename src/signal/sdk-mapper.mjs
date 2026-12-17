/**
 * Pure mapper from SmartSpectra protobuf Metrics + ValidationStatus + frame/error
 * events into the unified SignalFrame interface.
 *
 * Kept pure (no native koffi imports) so unit tests and camera-log replay tests
 * can verify SDK decoding, breath separation, short-fault grace, and diagnostics
 * without opening a camera.
 */

import {
  BREATH_RATE_WINDOW_SECONDS,
  BREATH_WINDOW_MS,
  PULSE_CONFIDENCE,
  NO_FACE_GRACE_MS,
  PULSE_WINDOW_SECONDS,
  SHORT_FAULT_GRACE_MS,
  VALIDATION_CODE_TO_KEY,
  buildValidationState,
  clamp,
  createEmptySignalFrame,
  evaluateJudgingReadiness,
} from './signal-types.mjs';

const EXPRESSION_TYPE_HAPPY = 5;
const VELOCITY_LAG_MS = 180;
const TRACE_FRESHNESS_MS = 2000;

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

    // Raw & graced validation tracking (starts faulted until first OK arrives)
    this.currentValidationKey = 'CAMERA_TUNING';
    this.currentValidationHint = 'Waiting for camera signal.';
    this.breathFaultSinceMs = -100000;
    this.faceFaultSinceMs = -100000;

    // Rolling chest trace buffer (time-indexed in ms) for sampling-rate-independent
    // 200 ms-lag RMS velocity breath activity detection.
    this.traceSamples = [];
    this.baselineVel = 1.6;
    this.lastTraceValue = null;
    this.lastTraceMs = null;
    this.lastTraceReceivedMs = null;
    this.lastBreathRate = null;
    this.lastBreathRateConf = 0;
    this.lastBreathStable = false;

    // Pulse state (12 s rolling average window) + raw diagnostic fields
    this.lastPulseBpm = null;
    this.lastPulseAt = null;
    this.blinkCount = 0;
    this.lastBlinkAt = null;
    this.rawPulseValue = null;
    this.rawPulseConf = 0;
    this.rawPulseStable = false;
    this.lastPulseConf = 0;
    this.lastPulseStable = false;
    this.lastPulseTrace = null;

    // Face state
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

    // Diagnostics (numbers/counts only — never pixels, landmarks, or keys)
    this.frameTimestampsMs = [];
    this.frameWidth = null;
    this.frameHeight = null;
    this.framesSentThrough = 0;
    this.framesDropped = 0;
    this.metricsPackets = 0;
    this.lastErrorCode = null;
    this.groupCounts = {
      breathingRate: 0,
      breathingUpperTrace: 0,
      breathingLowerTrace: 0,
      cardioPulseRate: 0,
      cardioPulseRateNonZeroConf: 0,
      cardioApTrace: 0,
      cardioApTraceNonZeroConf: 0,
      cardioHrv: 0,
      faceLandmarks: 0,
      faceBlink: 0,
      faceTalk: 0,
      faceExpression: 0,
    };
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

  onFrameSentThrough(sent, timestampUs = 0, nowMs = Date.now()) {
    if (sent) this.framesSentThrough += 1;
    else this.framesDropped += 1;

    const tMs = timestampUs > 0 ? tsToNumber(timestampUs) / 1000 : nowMs;
    this.frameTimestampsMs.push(tMs);
    const cutoff = tMs - 3000;
    while (this.frameTimestampsMs.length > 0 && this.frameTimestampsMs[0] < cutoff) {
      this.frameTimestampsMs.shift();
    }
  }

  onVideoFrameMeta(width, height) {
    if (Number.isFinite(width) && width > 0) this.frameWidth = Math.round(width);
    if (Number.isFinite(height) && height > 0) this.frameHeight = Math.round(height);
  }

  onSdkError(code) {
    this.lastErrorCode = code ?? null;
  }

  onValidationStatus(codeInt, hint = '', nowMs = Date.now()) {
    const key = VALIDATION_CODE_TO_KEY[codeInt] ?? 'SIGNAL_WEAK';
    this.currentValidationKey = key;
    this.currentValidationHint = hint || '';

    if (key === 'OK') {
      this.breathFaultSinceMs = null;
      this.faceFaultSinceMs = null;
      return;
    }

    if (this.breathFaultSinceMs === null) {
      this.breathFaultSinceMs = nowMs;
    }

    // Chest-only loss does NOT mark face/pulse as faulted!
    if (key === 'CHEST_NOT_VISIBLE') {
      this.faceFaultSinceMs = null;
    } else if (this.faceFaultSinceMs === null) {
      this.faceFaultSinceMs = nowMs;
    }
  }

  /**
   * Direct raw chest-trace injection (used by replay tests & onMetrics).
   * `sampleTsMs` is the sample's own timestamp (for velocity dt); `receivedWallMs`
   * is in the same clock domain as `getFrame(nowMs)` (for freshness).
   */
  pushBreathTraceSample(value, sampleTsMs, stable = true, receivedWallMs = sampleTsMs) {
    if (!Number.isFinite(value)) return;
    if (this.traceSamples.length > 0 && sampleTsMs < this.traceSamples[this.traceSamples.length - 1].tsMs - 5000) {
      this.traceSamples = [];
    }
    this.traceSamples.push({
      value: Number(value),
      stable: Boolean(stable),
      tsMs: sampleTsMs,
    });
    const cutoff = sampleTsMs - BREATH_WINDOW_MS;
    while (this.traceSamples.length > 2 && this.traceSamples[0].tsMs < cutoff) {
      this.traceSamples.shift();
    }
    if (this.traceSamples.length > 180) {
      this.traceSamples.splice(0, this.traceSamples.length - 180);
    }
    this.lastTraceValue = Number(value);
    this.lastTraceMs = sampleTsMs;
    this.lastTraceReceivedMs = receivedWallMs;
  }

  onMetrics(metrics, nowMs = Date.now()) {
    if (!metrics || typeof metrics !== 'object') return;
    if (this.sessionStartMs === null) {
      this.sessionStartMs = nowMs;
    }
    this.metricsPackets += 1;

    // 1. Breathing rate & real-time upper/lower trace.
    const breathing = metrics.breathing;
    if (breathing) {
      const rateArr = breathing.rate;
      if (Array.isArray(rateArr) && rateArr.length > 0) {
        this.groupCounts.breathingRate += rateArr.length;
        const latest = rateArr[rateArr.length - 1];
        const conf = clamp(Number(latest.confidence ?? 0), 0, 100);
        this.lastBreathRateConf = conf;
        this.lastBreathStable = Boolean(latest.stable);
        if (conf > 0 && Number.isFinite(latest.value) && latest.value > 0) {
          this.lastBreathRate = Number(latest.value);
        }
      }

      if (Array.isArray(breathing.upperTrace) && breathing.upperTrace.length > 0) {
        this.groupCounts.breathingUpperTrace += breathing.upperTrace.length;
      }
      if (Array.isArray(breathing.lowerTrace) && breathing.lowerTrace.length > 0) {
        this.groupCounts.breathingLowerTrace += breathing.lowerTrace.length;
      }

      const traceArr =
        Array.isArray(breathing.upperTrace) && breathing.upperTrace.length > 0
          ? breathing.upperTrace
          : breathing.lowerTrace;

      if (Array.isArray(traceArr) && traceArr.length > 0) {
        for (const sample of traceArr) {
          if (!Number.isFinite(sample.value)) continue;
          const tsUs = tsToNumber(sample.timestamp);
          const tsMs = tsUs > 0 ? tsUs / 1000 : nowMs;
          this.pushBreathTraceSample(sample.value, tsMs, Boolean(sample.stable), nowMs);
        }
      }
    }

    // 2. Cardio: pulse rate (12 s rolling average), arterial pressure waveform, HRV.
    const cardio = metrics.cardio;
    if (cardio) {
      const pulseArr = cardio.pulseRate;
      if (Array.isArray(pulseArr) && pulseArr.length > 0) {
        this.groupCounts.cardioPulseRate += pulseArr.length;
        for (const s of pulseArr) {
          if (Number(s?.confidence ?? 0) > 0) {
            this.groupCounts.cardioPulseRateNonZeroConf += 1;
          }
        }
        const latest = pulseArr[pulseArr.length - 1];
        const conf = clamp(Number(latest.confidence ?? 0), 0, 100);
        this.rawPulseValue = Number.isFinite(latest.value) ? Number(latest.value) : null;
        this.rawPulseConf = conf;
        this.rawPulseStable = Boolean(latest.stable);
        this.lastPulseConf = conf;
        this.lastPulseAt = nowMs;
        this.lastPulseStable = latest.stable === true && conf >= PULSE_CONFIDENCE &&
          Number.isFinite(latest.value) && latest.value >= 30 && latest.value <= 200;
        this.lastPulseBpm = this.lastPulseStable ? latest.value : null;
      }

      const apArr = cardio.arterialPressureTrace;
      if (Array.isArray(apArr) && apArr.length > 0) {
        this.groupCounts.cardioApTrace += apArr.length;
        for (const s of apArr) {
          if (Number(s?.confidence ?? 0) > 0) {
            this.groupCounts.cardioApTraceNonZeroConf += 1;
          }
        }
        const latest = apArr[apArr.length - 1];
        if (Number.isFinite(latest.value)) {
          this.lastPulseTrace = Number(latest.value);
        }
      }

      if (Array.isArray(cardio.hrv) && cardio.hrv.length > 0) {
        this.groupCounts.cardioHrv += cardio.hrv.length;
      }
    }

    // 3. Face: blinking, talking, expressions (smile = HAPPY), landmarks stillness.
    const face = metrics.face;
    if (face) {
      if (Array.isArray(face.blinking) && face.blinking.length > 0) {
        this.groupCounts.faceBlink += face.blinking.length;
        // A whole blink can fit between two renderer messages.
        for (const sample of face.blinking) {
          this.blinkStable = sample.stable === true;
          if (!this.blinkDetected && sample.detected && this.blinkStable &&
              ['OK', 'CHEST_NOT_VISIBLE'].includes(this.currentValidationKey)) this.blinkCount++;
          this.blinkDetected = Boolean(sample.detected);
        }
        this.lastBlinkAt = nowMs;
      }

      if (Array.isArray(face.talking) && face.talking.length > 0) {
        this.groupCounts.faceTalk += face.talking.length;
        const latest = face.talking[face.talking.length - 1];
        this.talkDetected = Boolean(latest.detected);
        this.talkStable = Boolean(latest.stable);
      }

      if (Array.isArray(face.expression) && face.expression.length > 0) {
        this.groupCounts.faceExpression += face.expression.length;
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
        this.groupCounts.faceLandmarks += face.landmarks.length;
        const latest = face.landmarks[face.landmarks.length - 1];
        this.landmarksStable = Boolean(latest.stable);
        const pts = Array.isArray(latest.value) ? latest.value : [];
        const nose = pts[1] ?? pts[0];
        if (nose && Number.isFinite(nose.x) && Number.isFinite(nose.y)) {
          if (!latest.reset && this.prevNosePoint) {
            const dx = nose.x - this.prevNosePoint.x;
            const dy = nose.y - this.prevNosePoint.y;
            const dist = Math.hypot(dx, dy);
            const instantStill = clamp(1 - dist / 14, 0, 1);
            this.stillnessScore = this.stillnessScore * 0.7 + instantStill * 0.3;
          }
          this.prevNosePoint = { x: nose.x, y: nose.y };
        }
      }
    }
  }

  /**
   * Compute fast, turnaround-immune breath activity using 200 ms-lag RMS chest
   * velocity over a 1.6 s window (roughly half a normal breath cycle).
   *
   * Proven on real camera replay to cut breathe-vs-hold overlap from 25.6% to ~11.8%
   * while remaining sampling-rate independent (10 Hz to 30 Hz).
   */
  _computeFastBreathState(nowMs, breathFaultActive) {
    const fresh =
      this.lastTraceReceivedMs !== null &&
      Math.abs(nowMs - this.lastTraceReceivedMs) <= TRACE_FRESHNESS_MS;
    const buf = this.traceSamples;
    if (buf.length < 4 || !fresh) {
      return { activity: 0, exhaling: false, holding: false, traceQuality: 0, traceFresh: false };
    }

    let sumSqVel = 0;
    let velCount = 0;
    for (let i = 1; i < buf.length; i++) {
      let j = i - 1;
      while (j > 0 && buf[i].tsMs - buf[j].tsMs < VELOCITY_LAG_MS) {
        j -= 1;
      }
      const dtSec = (buf[i].tsMs - buf[j].tsMs) / 1000;
      if (dtSec >= 0.08 && dtSec <= 0.7) {
        const vel = (buf[i].value - buf[j].value) / dtSec;
        sumSqVel += vel * vel;
        velCount += 1;
      }
    }

    if (velCount < 2) {
      return { activity: 0, exhaling: false, holding: false, traceQuality: 0, traceFresh: false };
    }

    const rmsVel = Math.sqrt(sumSqVel / velCount);
    // Slowly adapt baseline velocity during active breathing only.
    if (!breathFaultActive && rmsVel > 0.35) {
      this.baselineVel = this.baselineVel * 0.992 + rmsVel * 0.008;
    }

    const normActivity = clamp(rmsVel / Math.max(this.baselineVel * 1.45, 0.8), 0, 1);

    // Recent ~350 ms slope for clear exhale detection (steam + sniff fail).
    const lastSample = buf[buf.length - 1];
    let k = buf.length - 2;
    while (k > 0 && lastSample.tsMs - buf[k].tsMs < 320) k -= 1;
    const slopeDt = Math.max(0.08, (lastSample.tsMs - buf[k].tsMs) / 1000);
    const recentVel = (lastSample.value - buf[k].value) / slopeDt;
    const exhaling = recentVel < -Math.max(this.baselineVel * 0.45, 0.45) && normActivity > 0.32;
    const holding = normActivity < 0.22;

    // Live chest trace quality comes from trace freshness + validation status —
    // NOT from the 30 s periodic breathing-rate confidence (which naturally drops to
    // 30-39 right after breath holds!).
    const stableRatio = buf.filter((s) => s.stable).length / buf.length;
    const traceQuality = !breathFaultActive
      ? Math.round(clamp(58 + stableRatio * 34, 0, 100))
      : Math.round(clamp(18 + stableRatio * 10, 0, 28));

    return {
      activity: Math.round(normActivity * 1000) / 1000,
      exhaling,
      holding,
      traceQuality,
      traceFresh: true,
    };
  }

  _computeMeasuredFps() {
    const arr = this.frameTimestampsMs;
    if (arr.length < 4) return null;
    const spanSec = (arr[arr.length - 1] - arr[0]) / 1000;
    if (spanSec <= 0.2) return null;
    return Math.round(((arr.length - 1) / spanSec) * 10) / 10;
  }

  getFrame(nowMs = Date.now()) {
    const frame = createEmptySignalFrame('sdk', nowMs);
    frame.cameraActive = this.cameraActive;
    frame.validation = buildValidationState(this.currentValidationKey, this.currentValidationHint);

    const elapsedSec =
      this.sessionStartMs !== null ? Math.max(0, (nowMs - this.sessionStartMs) / 1000) : 0;

    // Short-fault grace (< 1.0 s non-OK validation does not pause; NO_FACE_FOUND graces 0.6 s).
    const code = frame.validation.code;
    const graceMs =
      code === 'NO_FACE_FOUND' || code === 'CAMERA_TUNING' ? NO_FACE_GRACE_MS : SHORT_FAULT_GRACE_MS;

    const breathFaultActive =
      !frame.validation.ok &&
      this.breathFaultSinceMs !== null &&
      nowMs - this.breathFaultSinceMs >= graceMs;

    const faceFaultActive =
      !frame.validation.ok &&
      code !== 'CHEST_NOT_VISIBLE' &&
      this.faceFaultSinceMs !== null &&
      nowMs - this.faceFaultSinceMs >= graceMs;

    // Breathing
    const fastBreath = this._computeFastBreathState(nowMs, breathFaultActive);
    const breathQuality = !breathFaultActive
      ? Math.max(fastBreath.traceQuality, Math.round(this.lastBreathRateConf))
      : Math.min(fastBreath.traceQuality, 25);

    frame.breath = {
      rateBpm: this.lastBreathRate !== null ? Math.round(this.lastBreathRate * 10) / 10 : null,
      rateConfidence: Math.round(this.lastBreathRateConf),
      traceValue: this.lastTraceValue,
      activity: fastBreath.activity,
      exhaling: fastBreath.exhaling,
      holding: fastBreath.holding,
      quality: breathQuality,
      stable: !breathFaultActive && (this.lastBreathStable || fastBreath.traceFresh),
      warmupProgress: clamp(elapsedSec / BREATH_RATE_WINDOW_SECONDS, 0, 1),
    };

    // Pulse (12 s average — never invent a value before SDK produces one).
    const pulseQuality = Math.round(this.lastPulseConf);
    // One missed 1 Hz update must not turn a single spike into a loss.
    const pulseFresh = this.lastPulseAt !== null && nowMs - this.lastPulseAt < 2000;
    frame.pulse = {
      bpm: this.lastPulseBpm !== null ? Math.round(this.lastPulseBpm) : null,
      rawValue: this.rawPulseValue !== null ? Math.round(this.rawPulseValue * 10) / 10 : null,
      rawConfidence: Math.round(this.rawPulseConf),
      rawStable: this.rawPulseStable,
      traceValue: this.lastPulseTrace,
      quality: !faceFaultActive ? pulseQuality : Math.min(pulseQuality, 25),
      stable: !faceFaultActive && pulseFresh && this.lastPulseStable,
      delaySeconds: PULSE_WINDOW_SECONDS,
      warmupProgress: clamp(elapsedSec / PULSE_WINDOW_SECONDS, 0, 1),
    };

    // Face (stays active when only chest is lost!).
    const faceBaseQuality = !faceFaultActive
      ? this.landmarksStable || this.expressionStable || this.blinkStable
        ? 85
        : 65
      : 15;

    frame.face = {
      blink: {
        detected: this.blinkDetected,
        count: this.blinkCount,
        quality: !faceFaultActive && this.blinkStable && nowMs - this.lastBlinkAt < 500 ? 88 : 0,
        stable: !faceFaultActive && this.blinkStable,
      },
      smile: {
        detected: this.smileDetected,
        score: this.smileScore,
        quality: !faceFaultActive && this.expressionStable ? 88 : faceBaseQuality,
        stable: !faceFaultActive && this.expressionStable,
      },
      talk: {
        detected: this.talkDetected,
        quality: !faceFaultActive && this.talkStable ? 88 : faceBaseQuality,
        stable: !faceFaultActive && this.talkStable,
      },
      stillness: {
        score: !faceFaultActive && frame.validation.stillnessOk ? this.stillnessScore : 0.2,
        quality: faceBaseQuality,
        stable: !faceFaultActive && frame.validation.stillnessOk && this.landmarksStable,
      },
    };

    frame.diagnostics = {
      measuredFps: this._computeMeasuredFps(),
      frameWidth: this.frameWidth,
      frameHeight: this.frameHeight,
      framesSentThrough: this.framesSentThrough,
      framesDropped: this.framesDropped,
      metricsPackets: this.metricsPackets,
      groupCounts: { ...this.groupCounts },
      lastErrorCode: this.lastErrorCode,
    };

    const readiness = evaluateJudgingReadiness(frame, {
      breathFaultActive,
      faceFaultActive,
    });
    frame.overallQuality = readiness.overallQuality;
    frame.judgingReady = readiness.judgingReady;
    frame.breathJudgingReady = readiness.breathJudgingReady;
    frame.faceJudgingReady = readiness.faceJudgingReady;
    frame.pulseJudgingReady = readiness.pulseJudgingReady;
    return frame;
  }
}
