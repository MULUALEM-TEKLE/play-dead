/**
 * Shared signal contract for Play Dead.
 * Both the real SmartSpectra SDK adapter and the keyboard simulated source
 * emit SignalFrame objects with this exact shape. Game logic never branches
 * on `source`; UI uses `source === 'simulated'` only to show the required
 * "SIMULATED" label and key legend.
 */

export const PULSE_WINDOW_SECONDS = 12;
export const BREATH_RATE_WINDOW_SECONDS = 30;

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

export const VALIDATION_HINTS = Object.freeze({
  OK: 'Good signal.',
  NO_FACE_FOUND: 'Show your face to the camera.',
  MULTIPLE_FACES_FOUND: 'Keep only one person in view.',
  FACE_NOT_CENTERED: 'Center your face in the frame.',
  FACE_SIZE_OUT_OF_RANGE: 'Adjust your distance from the camera.',
  TOO_DARK: 'Add even light on your face.',
  TOO_BRIGHT: 'Reduce bright light or backlight.',
  CHEST_NOT_VISIBLE: 'Tilt the screen so your upper chest is in view.',
  CAMERA_TUNING: 'Wait a moment while the camera adjusts.',
  FRAME_RATE_TOO_LOW: 'Add light or close heavy apps for a steady frame rate.',
  EXCESSIVE_MOTION: 'Hold still.',
  FACE_TOO_CLOSE: 'Move slightly back from the camera.',
  FACE_TOO_FAR: 'Move closer to the camera.',
  FACE_TOO_HIGH: 'Move slightly down or tilt the camera up.',
  FACE_TOO_LOW: 'Move slightly up or tilt the camera down.',
  FACE_NOT_FORWARD: 'Face the camera directly.',
  SIGNAL_WEAK: 'Reading is weak. Hold still in even light.',
});

export const MIN_BREATH_QUALITY_FOR_JUDGING = 40;
export const MIN_OVERALL_QUALITY_FOR_JUDGING = 40;

/**
 * Build structured validation flags from a validation code key and hint.
 */
export function buildValidationState(codeKey, rawHint = '') {
  const code = VALIDATION_HINTS[codeKey] ? codeKey : 'SIGNAL_WEAK';
  const hint = rawHint && rawHint.trim().length > 0 ? rawHint.trim() : VALIDATION_HINTS[code];

  const lightOk = code !== 'TOO_DARK' && code !== 'TOO_BRIGHT' && code !== 'FRAME_RATE_TOO_LOW';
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
    lightOk,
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
    overallQuality: 0,
    judgingReady: false,
  };
}

/**
 * Compute overall quality and whether judging may run.
 * Judging pauses whenever validation fails or breath/overall quality is weak.
 */
export function evaluateJudgingReadiness(frame) {
  const valOk = Boolean(frame.validation && frame.validation.ok);
  const breathQ = clamp(frame.breath?.quality ?? 0, 0, 100);
  const pulseQ = clamp(frame.pulse?.quality ?? 0, 0, 100);
  const faceQ = clamp(frame.face?.stillness?.quality ?? 0, 0, 100);

  // Breath is the primary fast signal for the bear round; pulse warms up over 12 s.
  // Weight breath and face readiness heavily; include pulse when it has warmed up.
  let overall = breathQ * 0.55 + faceQ * 0.25 + (pulseQ > 0 ? pulseQ * 0.2 : breathQ * 0.2);
  if (!valOk) {
    overall = Math.min(overall, 25);
  }
  overall = Math.round(clamp(overall, 0, 100));

  const judgingReady =
    valOk &&
    breathQ >= MIN_BREATH_QUALITY_FOR_JUDGING &&
    overall >= MIN_OVERALL_QUALITY_FOR_JUDGING;

  return { overallQuality: overall, judgingReady };
}

export function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}
