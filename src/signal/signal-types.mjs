/**
 * Shared signal contract for Play Dead.
 * Both the real SmartSpectra SDK adapter and the keyboard simulated source
 * emit SignalFrame objects with this exact shape. Game logic never branches
 * on `source`; UI uses `source === 'simulated'` only to show the required
 * "SIMULATED" label and key legend.
 */

export const PULSE_WINDOW_SECONDS = 12;
export const PULSE_CONFIDENCE = 60;
export const PULSE_PAUSE_SEC = 5;
export const BREATH_WINDOW_MS = 1600;
export const HOLD_GRACE_SEC = 0.6 + BREATH_WINDOW_MS / 1000;

export function reliablePulse(pulse) {
  return Number.isFinite(pulse?.bpm) && pulse.bpm > 0 && pulse.stable === true &&
    pulse.quality >= PULSE_CONFIDENCE && pulse.rawStable !== false &&
    (pulse.rawConfidence ?? pulse.quality) >= PULSE_CONFIDENCE;
}
export const BREATH_RATE_WINDOW_SECONDS = 30;

/**
 * Short transient validation faults under this duration (ms) do not pause judging.
 */
export const SHORT_FAULT_GRACE_MS = 1000;
export const NO_FACE_GRACE_MS = 600;

/**
 * Mirrors SmartSpectra ValidationCode integer values.
 * @see https://smartspectra.presagetech.com/docs/nodejs/api-reference
 */
export const VALIDATION_CODE_TO_KEY = Object.freeze({
  0: 'OK',
  1: 'NO_FACE_FOUND',
  2: 'MULTIPLE_FACES_FOUND',
  3: 'FACE_NOT_CENTERED',
  4: 'FACE_SIZE_OUT_OF_RANGE',
  5: 'TOO_DARK',
  6: 'TOO_BRIGHT',
  7: 'CHEST_NOT_VISIBLE',
  10: 'CAMERA_TUNING',
  11: 'FRAME_RATE_TOO_LOW',
  12: 'EXCESSIVE_MOTION',
  13: 'FACE_TOO_CLOSE',
  14: 'FACE_TOO_FAR',
  15: 'FACE_TOO_HIGH',
  16: 'FACE_TOO_LOW',
  17: 'FACE_NOT_FORWARD',
});

/**
 * One plain, actionable instruction per validation code (STE).
 */
export const VALIDATION_HINTS = Object.freeze({
  OK: 'Good position.',
  NO_FACE_FOUND: 'Sit in front of the screen so I can see your face.',
  MULTIPLE_FACES_FOUND: 'Keep only one person in front of the camera.',
  FACE_NOT_CENTERED: 'Center your face and chest in the frame.',
  FACE_SIZE_OUT_OF_RANGE: 'Move slightly back or closer so your face fits the outline.',
  TOO_DARK: 'Add front light on your face.',
  TOO_BRIGHT: 'Reduce bright light behind or on your face.',
  CHEST_NOT_VISIBLE: 'Move back a little: I must see your chest.',
  CAMERA_TUNING: 'Hold still while the camera adjusts.',
  FRAME_RATE_TOO_LOW: 'Add light or close heavy apps for a steady frame rate.',
  EXCESSIVE_MOTION: 'Hold still.',
  FACE_TOO_CLOSE: 'Move back a little.',
  FACE_TOO_FAR: 'Move closer a little.',
  FACE_TOO_HIGH: 'Tilt the screen up or sit slightly lower.',
  FACE_TOO_LOW: 'Tilt the screen down or sit slightly taller.',
  FACE_NOT_FORWARD: 'Face the screen directly.',
  SIGNAL_WEAK: 'Hold still in even front light.',
});

export const MIN_BREATH_QUALITY_FOR_JUDGING = 30;
export const MIN_FACE_QUALITY_FOR_JUDGING = 35;
export const MIN_OVERALL_QUALITY_FOR_JUDGING = 30;

/**
 * Build structured validation flags from a validation code key and hint.
 */
export function buildValidationState(codeKey, rawHint = '') {
  const code = VALIDATION_HINTS[codeKey] ? codeKey : 'SIGNAL_WEAK';
  const hint = VALIDATION_HINTS[code] || rawHint || 'Hold still in even front light.';
  const rawSdkHint = rawHint && rawHint.trim().length > 0 ? rawHint.trim() : hint;

  const lightOk = code !== 'TOO_DARK' && code !== 'TOO_BRIGHT' && code !== 'FRAME_RATE_TOO_LOW';
  const chestOk = code !== 'CHEST_NOT_VISIBLE';
  const distanceOk =
    code !== 'FACE_TOO_CLOSE' &&
    code !== 'FACE_TOO_FAR' &&
    code !== 'FACE_SIZE_OUT_OF_RANGE' &&
    code !== 'CHEST_NOT_VISIBLE' &&
    code !== 'FACE_NOT_CENTERED' &&
    code !== 'FACE_TOO_HIGH' &&
    code !== 'FACE_TOO_LOW' &&
    code !== 'FACE_NOT_FORWARD' &&
    code !== 'NO_FACE_FOUND' &&
    code !== 'MULTIPLE_FACES_FOUND';
  const stillnessOk = code !== 'EXCESSIVE_MOTION' && code !== 'CAMERA_TUNING';
  const faceOk =
    code !== 'NO_FACE_FOUND' &&
    code !== 'MULTIPLE_FACES_FOUND' &&
    code !== 'FACE_NOT_FORWARD';

  return {
    ok: code === 'OK',
    code,
    hint,
    rawSdkHint,
    lightOk,
    chestOk,
    distanceOk,
    stillnessOk,
    faceOk,
  };
}

/**
 * Create a clean neutral SignalFrame with no invented numbers.
 */
export function createEmptySignalFrame(source, timestampMs = 0) {
  return {
    source,
    timestampMs,
    cameraActive: false,
    validation: buildValidationState('CAMERA_TUNING', 'Waiting for signal.'),
    breath: {
      rateBpm: null,
      rateConfidence: 0,
      traceValue: null,
      activity: 0,
      exhaling: false,
      holding: false,
      quality: 0,
      stable: false,
      warmupProgress: 0,
    },
    pulse: {
      bpm: null,
      rawValue: null,
      rawConfidence: 0,
      rawStable: false,
      traceValue: null,
      quality: 0,
      stable: false,
      delaySeconds: PULSE_WINDOW_SECONDS,
      warmupProgress: 0,
    },
    face: {
      blink: { detected: false, quality: 0, stable: false },
      smile: { detected: false, score: 0, quality: 0, stable: false },
      talk: { detected: false, quality: 0, stable: false },
      stillness: { score: 1, quality: 0, stable: false },
    },
    diagnostics: {
      measuredFps: null,
      frameWidth: null,
      frameHeight: null,
      framesSentThrough: 0,
      framesDropped: 0,
      metricsPackets: 0,
      groupCounts: {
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
      },
      lastErrorCode: null,
    },
    overallQuality: 0,
    judgingReady: false,
    breathJudgingReady: false,
    faceJudgingReady: false,
    pulseJudgingReady: false,
  };
}

/**
 * Compute overall quality and per-channel judging readiness.
 *
 * Key rules:
 * - Short transient faults (< 1 s) are absorbed via `faultGraceActive` so brief
 *   glitches do not pause the game.
 * - When ONLY the chest is lost (`CHEST_NOT_VISIBLE`), `faceJudgingReady` and
 *   `pulseJudgingReady` remain true while `breathJudgingReady` pauses.
 */
export function evaluateJudgingReadiness(frame, options = {}) {
  const breathFaultActive = options.breathFaultActive ?? !frame.validation?.ok;
  const faceFaultActive =
    options.faceFaultActive ??
    Boolean(frame.validation && !frame.validation.ok && frame.validation.code !== 'CHEST_NOT_VISIBLE');

  const breathQ = clamp(frame.breath?.quality ?? 0, 0, 100);
  const pulseQ = clamp(frame.pulse?.quality ?? 0, 0, 100);
  const faceQ = clamp(frame.face?.stillness?.quality ?? 0, 0, 100);

  let overall = breathQ * 0.55 + faceQ * 0.25 + (pulseQ > 0 ? pulseQ * 0.2 : breathQ * 0.2);
  if (breathFaultActive && faceFaultActive) {
    overall = Math.min(overall, 25);
  } else if (breathFaultActive) {
    // Chest lost only: face still valid, keep honest partial overall quality.
    overall = Math.min(overall, 55);
  }
  overall = Math.round(clamp(overall, 0, 100));

  const breathJudgingReady = !breathFaultActive && breathQ >= MIN_BREATH_QUALITY_FOR_JUDGING;
  const faceJudgingReady = !faceFaultActive && faceQ >= MIN_FACE_QUALITY_FOR_JUDGING;
  const pulseJudgingReady = faceJudgingReady && reliablePulse(frame.pulse);

  // Overall judgingReady is true when breath (primary) is ready; phase-specific
  // logic in BearRoundEngine checks breathJudgingReady vs faceJudgingReady directly.
  const judgingReady = breathJudgingReady && overall >= MIN_OVERALL_QUALITY_FOR_JUDGING;

  return {
    overallQuality: overall,
    judgingReady,
    breathJudgingReady,
    faceJudgingReady,
    pulseJudgingReady,
  };
}

export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}
