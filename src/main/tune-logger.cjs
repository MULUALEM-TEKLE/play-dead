'use strict';

/**
 * Numbers-only JSON Lines tuning logger for `pnpm run tune`.
 *
 * Privacy invariants:
 * - Completely inactive unless explicitly enabled via `--tune`. Normal `pnpm start` writes nothing.
 * - Writes ONLY numbers, booleans, and short enum/reason strings into `_/tune/<run>.jsonl`.
 * - Structurally refuses/strips any pictures, buffers, face landmark arrays, or secrets.
 */

const fs = require('fs');
const path = require('path');

function finiteOrNull(v, decimals = 4) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const p = Math.pow(10, decimals);
  return Math.round(v * p) / p;
}

function intOrZero(v) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
}

function shortStr(v, maxLen = 160) {
  if (typeof v !== 'string') return null;
  return v.slice(0, maxLen);
}

function sanitizeGroupCounts(raw) {
  const g = raw && typeof raw === 'object' ? raw : {};
  return {
    breathingRate: intOrZero(g.breathingRate),
    breathingUpperTrace: intOrZero(g.breathingUpperTrace),
    breathingLowerTrace: intOrZero(g.breathingLowerTrace),
    cardioPulseRate: intOrZero(g.cardioPulseRate),
    cardioPulseRateNonZeroConf: intOrZero(g.cardioPulseRateNonZeroConf),
    cardioApTrace: intOrZero(g.cardioApTrace),
    cardioApTraceNonZeroConf: intOrZero(g.cardioApTraceNonZeroConf),
    cardioHrv: intOrZero(g.cardioHrv),
    faceLandmarks: intOrZero(g.faceLandmarks),
    faceBlink: intOrZero(g.faceBlink),
    faceTalk: intOrZero(g.faceTalk),
    faceExpression: intOrZero(g.faceExpression),
  };
}

/**
 * Sanitize an incoming renderer tune record down to strictly whitelisted
 * numeric / enum / short-reason fields. Never allows images, buffers,
 * face landmark points, or API key material.
 */
function sanitizeTuneRecord(raw, startedAtMs) {
  if (!raw || typeof raw !== 'object') return null;
  const nowMs = Date.now();
  const breath = raw.breath && typeof raw.breath === 'object' ? raw.breath : {};
  const pulse = raw.pulse && typeof raw.pulse === 'object' ? raw.pulse : {};
  const quality = raw.quality && typeof raw.quality === 'object' ? raw.quality : {};
  const face = raw.face && typeof raw.face === 'object' ? raw.face : {};
  const diag = raw.diagnostics && typeof raw.diagnostics === 'object' ? raw.diagnostics : {};
  const judgement =
    raw.judgement && typeof raw.judgement === 'object'
      ? {
          outcome: shortStr(raw.judgement.outcome, 32),
          reason: shortStr(raw.judgement.reason, 180),
          metricValue: finiteOrNull(raw.judgement.metricValue, 4),
          threshold: finiteOrNull(raw.judgement.threshold, 4),
        }
      : null;

  return {
    tMs: Math.max(0, Math.round(Number.isFinite(raw.tMs) ? raw.tMs : nowMs - startedAtMs)),
    iso: new Date(nowMs).toISOString(),
    event: shortStr(raw.event || 'sample', 32),
    source: raw.source === 'sdk' ? 'sdk' : 'simulated',
    phase: shortStr(raw.phase || 'unknown', 40),
    warmupStep: shortStr(raw.warmupStep, 32),
    askedFor: shortStr(raw.askedFor || 'idle', 48),
    breath: {
      state: shortStr(breath.state || 'unknown', 24),
      rawTrace: finiteOrNull(breath.rawTrace, 5),
      rateBpm: finiteOrNull(breath.rateBpm, 2),
      rateConfidence: finiteOrNull(breath.rateConfidence, 1),
      activity: finiteOrNull(breath.activity, 4),
      exhaling: Boolean(breath.exhaling),
      holding: Boolean(breath.holding),
      threshold: finiteOrNull(breath.threshold, 4),
      quality: finiteOrNull(breath.quality, 1),
      stable: Boolean(breath.stable),
    },
    pulse: {
      bpm: finiteOrNull(pulse.bpm, 1),
      rawValue: finiteOrNull(pulse.rawValue, 2),
      rawConfidence: finiteOrNull(pulse.rawConfidence, 1),
      rawStable: Boolean(pulse.rawStable),
      traceValue: finiteOrNull(pulse.traceValue, 5),
      baselineBpm: finiteOrNull(pulse.baselineBpm, 1),
      deltaBpm: finiteOrNull(pulse.deltaBpm, 1),
      quality: finiteOrNull(pulse.quality, 1),
      stable: Boolean(pulse.stable),
    },
    quality: {
      overall: finiteOrNull(quality.overall, 1),
      judgingReady: Boolean(quality.judgingReady),
      breathReady: Boolean(quality.breathReady ?? quality.judgingReady),
      faceReady: Boolean(quality.faceReady ?? quality.judgingReady),
      pulseReady: Boolean(quality.pulseReady),
      validationCode: shortStr(quality.validationCode || 'UNKNOWN', 40),
    },
    face: {
      blink: Boolean(face.blink),
      blinkQuality: finiteOrNull(face.blinkQuality, 1),
      smile: Boolean(face.smile),
      smileScore: finiteOrNull(face.smileScore, 4),
      smileQuality: finiteOrNull(face.smileQuality, 1),
      talk: Boolean(face.talk),
      talkQuality: finiteOrNull(face.talkQuality, 1),
      stillness: finiteOrNull(face.stillness, 4),
    },
    diagnostics: {
      measuredFps: finiteOrNull(diag.measuredFps, 1),
      frameWidth: finiteOrNull(diag.frameWidth, 0),
      frameHeight: finiteOrNull(diag.frameHeight, 0),
      framesSentThrough: intOrZero(diag.framesSentThrough),
      framesDropped: intOrZero(diag.framesDropped),
      metricsPackets: intOrZero(diag.metricsPackets),
      groupCounts: sanitizeGroupCounts(diag.groupCounts),
      lastErrorCode:
        typeof diag.lastErrorCode === 'number'
          ? diag.lastErrorCode
          : shortStr(diag.lastErrorCode, 32),
    },
    judgement,
  };
}

/**
 * Sanitize a main-process SDK diagnostic event (`sdk_session_start`,
 * `sdk_status`, `sdk_validation`, `sdk_error`) with strict whitelisting.
 */
function sanitizeDiagnosticEvent(raw, startedAtMs) {
  if (!raw || typeof raw !== 'object') return null;
  const nowMs = Number.isFinite(raw._occurredAtMs) ? raw._occurredAtMs : Date.now();
  const ev = shortStr(raw.event, 32);
  if (!ev) return null;

  const base = {
    tMs: Math.max(0, Math.round(nowMs - (startedAtMs || nowMs))),
    iso: new Date(nowMs).toISOString(),
    event: ev,
    source: raw.source === 'sdk' ? 'sdk' : 'simulated',
  };

  if (ev === 'sdk_session_start') {
    const req = Array.isArray(raw.requestedMetrics)
      ? raw.requestedMetrics.filter((n) => Number.isInteger(n)).slice(0, 32)
      : [];
    return {
      ...base,
      sdkVersion: shortStr(raw.sdkVersion, 32),
      requestedMetrics: req,
      requestedWidth: finiteOrNull(raw.requestedWidth, 0),
      requestedHeight: finiteOrNull(raw.requestedHeight, 0),
      requestedFps: finiteOrNull(raw.requestedFps, 0),
      cameraCount: finiteOrNull(raw.cameraCount, 0),
      sdkCacheFileCount: finiteOrNull(raw.sdkCacheFileCount, 0),
    };
  }

  if (ev === 'sdk_status') {
    return {
      ...base,
      status: shortStr(raw.status, 32),
      statusCode: finiteOrNull(raw.statusCode, 0),
    };
  }

  if (ev === 'sdk_validation') {
    return {
      ...base,
      validationCodeInt: finiteOrNull(raw.validationCodeInt, 0),
      validationCode: shortStr(raw.validationCode, 40),
      sdkTimestampUs: finiteOrNull(raw.sdkTimestampUs, 0),
      hint: shortStr(raw.hint, 120),
    };
  }

  if (ev === 'sdk_error') {
    return {
      ...base,
      errorCode:
        typeof raw.errorCode === 'number' ? raw.errorCode : shortStr(raw.errorCode, 32),
      errorMessage: shortStr(raw.errorMessage, 220),
      retryable: Boolean(raw.retryable),
    };
  }

  return null;
}

class TuneLogger {
  constructor({ enabled = false, baseDir } = {}) {
    this.enabled = Boolean(enabled);
    this.baseDir = baseDir || path.resolve(__dirname, '..', '..', '_', 'tune');
    this.fd = null;
    this.currentFilePath = null;
    this.startedAtMs = 0;
    this.lineCount = 0;
    this.pendingDiagnostics = [];
  }

  startRun(source = 'simulated') {
    if (!this.enabled) return { active: false, filePath: null };
    // Preserve any SDK startup diagnostic events buffered just before startRun().
    const queued = this.pendingDiagnostics.slice();
    this.close();

    fs.mkdirSync(this.baseDir, { recursive: true });
    const now = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const safeSource = source === 'sdk' ? 'camera' : 'simulated';
    const filename = `tune-${stamp}-${safeSource}.jsonl`;
    this.currentFilePath = path.join(this.baseDir, filename);
    this.startedAtMs = Date.now();
    this.lineCount = 0;
    this.fd = fs.openSync(this.currentFilePath, 'a', 0o600);

    for (const item of queued) {
      this.writeDiagnostic(item);
    }

    return { active: true, filePath: this.currentFilePath };
  }

  write(rawRecord) {
    if (!this.enabled || this.fd === null) return false;
    const clean = sanitizeTuneRecord(rawRecord, this.startedAtMs);
    if (!clean) return false;
    fs.writeSync(this.fd, `${JSON.stringify(clean)}\n`, null, 'utf8');
    this.lineCount += 1;
    return true;
  }

  writeDiagnostic(rawDiag) {
    if (!this.enabled) return false;
    if (this.fd === null) {
      const stamped =
        rawDiag && typeof rawDiag === 'object'
          ? { ...rawDiag, _occurredAtMs: Date.now() }
          : rawDiag;
      this.pendingDiagnostics.push(stamped);
      if (this.pendingDiagnostics.length > 64) this.pendingDiagnostics.shift();
      return false;
    }
    const clean = sanitizeDiagnosticEvent(rawDiag, this.startedAtMs);
    if (!clean) return false;
    fs.writeSync(this.fd, `${JSON.stringify(clean)}\n`, null, 'utf8');
    this.lineCount += 1;
    return true;
  }

  getFilePath() {
    return this.currentFilePath;
  }

  close() {
    this.pendingDiagnostics = [];
    if (this.fd !== null) {
      try {
        fs.closeSync(this.fd);
      } catch {
        // Ignore close errors.
      }
      this.fd = null;
    }
  }
}

module.exports = {
  TuneLogger,
  sanitizeTuneRecord,
  sanitizeDiagnosticEvent,
};
