/**
 * Play Dead — Bear Round, Start Check, and Tune Warm-Up state machine.
 *
 * Pure, deterministic, host-steppable module (no DOM or Three.js dependencies).
 * Consumes only SignalFrame objects and NEVER branches on `signal.source`.
 */

import {
  HOLD_GRACE_SEC,
  PULSE_PAUSE_SEC,
  reliablePulse,
  MIN_BREATH_QUALITY_FOR_JUDGING,
  MIN_FACE_QUALITY_FOR_JUDGING,
  PULSE_WINDOW_SECONDS,
  clamp,
} from '../signal/signal-types.mjs';

import { VISIT, VISIT_SECONDS, isStare, visitPrompt } from './vulture-round.mjs';

export const MAX_HOLD_SECONDS = 8.0;

export const ROUND_PHASES = Object.freeze({
  CONSENT: 'consent',
  START_CHECK: 'start_check',
  TUNE_WARMUP: 'tune_warmup',
  VALLEY: 'valley',
  ...VISIT,
  APPROACH: 'approach',
  SNIFF_1_WARN: 'sniff_1_warn',
  SNIFF_1: 'sniff_1',
  BREATHE_PAUSE_1: 'breathe_pause_1',
  CHEST_LISTEN_WARN: 'chest_listen_warn',
  CHEST_LISTEN: 'chest_listen',
  BREATHE_PAUSE_2: 'breathe_pause_2',
  SNIFF_2_WARN: 'sniff_2_warn',
  SNIFF_2: 'sniff_2',
  VICTORY_DEPART: 'victory_depart',
  FAIL_OFFENDED: 'fail_offended',
  RESULT: 'result',
});

/**
 * Guided warm-up used in tune mode:
 * - 40 s breath/hold/smile/talk calibration
 * - followed by a 30 s uninterrupted stillness part for the pulse with a countdown.
 */
export const TUNE_WARMUP_STEPS = Object.freeze([
  Object.freeze({
    id: 'breathe_1',
    label: 'Breathe normally',
    instruction: 'Breathe calmly and evenly.',
    askedFor: 'breathe_normally',
    kind: 'breathe',
    durationSec: 10,
  }),
  Object.freeze({
    id: 'hold_1',
    label: 'Hold your breath',
    instruction: 'Hold still and do not exhale (5 s).',
    askedFor: 'hold_breath',
    kind: 'hold',
    durationSec: 5,
  }),
  Object.freeze({
    id: 'breathe_2',
    label: 'Breathe normally',
    instruction: 'Breathe calmly again.',
    askedFor: 'breathe_normally',
    kind: 'breathe',
    durationSec: 10,
  }),
  Object.freeze({
    id: 'hold_2',
    label: 'Hold your breath',
    instruction: 'One more short breath hold (5 s).',
    askedFor: 'hold_breath',
    kind: 'hold',
    durationSec: 5,
  }),
  Object.freeze({
    id: 'smile',
    label: 'Smile at the screen',
    instruction: 'Give a clear smile so we see your smile score.',
    askedFor: 'smile',
    kind: 'smile',
    durationSec: 5,
  }),
  Object.freeze({
    id: 'talk',
    label: 'Talk out loud',
    instruction: 'Say a few words aloud (for example, count from one to five).',
    askedFor: 'talk',
    kind: 'talk',
    durationSec: 5,
  }),
  Object.freeze({
    id: 'pulse_still',
    label: 'Sit still for pulse check',
    instruction: 'Sit completely still, face forward, breathe gently, and do not talk (30 s).',
    askedFor: 'still_for_pulse',
    kind: 'pulse_still',
    durationSec: 30,
  }),
]);

export const DEFAULT_CONFIG = Object.freeze({
  // Start check calibration requirements
  startCheckMinSteadySec: 3.0,
  startCheckPulseFallbackSec: 45.0,

  // Phase durations (every hold strictly <= MAX_HOLD_SECONDS = 8.0)
  valleySec: 0,
  hasVulture: false,
  approachSec: 4.5,
  sniffWarnSec: 1.3,
  sniff1HoldSec: 5.5,
  breathePause1Sec: 6.0,
  chestListenWarnSec: 1.4,
  chestListenBaseSec: 10.0,
  breathePause2Sec: 5.5,
  sniff2HoldSec: 7.0,
  victoryDepartSec: 3.0,
  failOffendedSec: 1.6, // = ATTACK_SEC in attack.mjs

  // Judging thresholds (breathActivityThreshold is calibrated from player's own calm breath)
  breathActivityThreshold: 0.42,
  // A breath fail needs the activity to stay at or above margin × threshold
  // for the whole sustain time. It resets only when activity drops below the
  // threshold itself, so a single spike or the exhale flag never counts.
  breathFailMargin: 1.1,
  breathFailSustainSec: 0.5,
  faceFailSustainSec: 0.45,
  // Talk needs a longer signal. The first one in a round is a warning.
  talkFailSustainSec: 0.8,
  shhShowSec: 1.6,
  // After this much waiting for a pulse, one listen judges by breath only.
  listenPulsePauseCapSec: 20,
  pulseHighDeltaBpm: 15,
  pulseCalmDeltaBpm: 8,
  pulseFailSustainSec: 3.0,
});

/**
 * Resolve per-channel readiness cleanly even when synthetic test fixtures only
 * set `judgingReady` and `validation`.
 */
export function getChannelReadiness(signal) {
  const code = signal?.validation?.code;
  const breathReady =
    signal?.breathJudgingReady !== undefined
      ? Boolean(signal.breathJudgingReady)
      : Boolean(signal?.judgingReady);
  const faceReady =
    signal?.faceJudgingReady !== undefined
      ? Boolean(signal.faceJudgingReady)
      : Boolean(
          signal?.judgingReady ||
            (code === 'CHEST_NOT_VISIBLE' &&
              (signal?.face?.stillness?.quality ?? 0) >= MIN_FACE_QUALITY_FOR_JUDGING),
        );
  const pulseReady = faceReady && signal?.pulseJudgingReady !== false && reliablePulse(signal?.pulse);
  return { breathReady, faceReady, pulseReady };
}

// Share the same live-reading gate with sound, HUD and both scenes.
export function isPulseReadingValid({ signal, baseline, pausedWeakSignal }) {
  return !pausedWeakSignal && !baseline?.breathOnlyMode && Number.isFinite(baseline?.pulseBpm)
    && Number.isFinite(signal?.pulse?.bpm) && signal.pulse.bpm > 0
    && getChannelReadiness(signal).pulseReady;
}

/**
 * Format duration in seconds: "39 seconds" under 60 s; minutes only from 60 s.
 */
export function formatDeadDuration(seconds) {
  const total = Math.max(0, Math.round(seconds));
  if (total < 60) {
    return total === 1 ? '1 second' : `${total} seconds`;
  }
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins} min ${secs} s`;
}

/**
 * Set breath threshold from the player's own calm breathing activity.
 */
export function computeBreathThresholdFromCalm(calmActivity) {
  if (!Number.isFinite(calmActivity) || calmActivity <= 0.05) {
    return DEFAULT_CONFIG.breathActivityThreshold;
  }
  return Math.round(clamp(calmActivity * 0.56, 0.18, 0.62) * 1000) / 1000;
}

/**
 * Set breath threshold from both calm breathing and breath-hold samples collected
 * during the guided tune warm-up.
 */
export function computeBreathThresholdFromWarmup(breatheSamples, holdSamples) {
  const bMed = median(breatheSamples);
  const hMed = median(holdSamples);
  if (bMed === null) return DEFAULT_CONFIG.breathActivityThreshold;
  if (hMed === null || bMed - hMed < 0.08) {
    return computeBreathThresholdFromCalm(bMed);
  }
  const midpoint = hMed + (bMed - hMed) * 0.48;
  return Math.round(clamp(midpoint, 0.16, 0.72) * 1000) / 1000;
}

/**
 * Decide whether talk detection can be trusted for this player.
 * Calm hits come from the breathe and hold steps, talk hits from the talk step.
 * Unknown (no talk step) is treated as unreliable: talk then only warns.
 */
export function talkCalibration({ talkHits = 0, talkFrames = 0, calmHits = 0, calmFrames = 0 } = {}) {
  const talkRate = talkFrames > 0 ? talkHits / talkFrames : null;
  const calmRate = calmFrames > 0 ? calmHits / calmFrames : null;
  const reliable = talkRate !== null && calmRate !== null && talkRate >= 0.5 && calmRate <= 0.1;
  return { talkRate, calmRate, reliable };
}

export class BearRoundEngine {
  constructor(config = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    // Enforce hard safety cap at construction time too.
    this.config.sniff1HoldSec = Math.min(this.config.sniff1HoldSec, MAX_HOLD_SECONDS);
    this.config.sniff2HoldSec = Math.min(this.config.sniff2HoldSec, MAX_HOLD_SECONDS);
    this.resetAll();
  }

  resetAll() {
    this.phase = ROUND_PHASES.CONSENT;
    this.phaseElapsed = 0;
    this.roundElapsed = 0;
    this.pausedWeakSignal = false;
    this.weakSignalHint = '';
    this.chestHint = '';
    this.weakSignalPauseCount = 0;
    this.practicePart = null;
    this._pendingEvents = [];

    // Start-check baseline calibration (never invents a pulse!)
    this.baseline = {
      ready: false,
      steadyElapsedSec: 0,
      totalCheckSec: 0,
      pulseWaitSec: 0,
      pulseTimedOut: false,
      breathOnlyMode: false,
      pulseSamples: [],
      breathRateSamples: [],
      breathActivitySamples: [],
      livePulseBpm: null,
      pulseBpm: null,
      breathRateBpm: null,
      calmBreathActivity: null,
      breathThreshold: this.config.breathActivityThreshold,
      thresholdSource: 'default', // 'default' | 'start_check' | 'tune_warmup'
      pulseDelaySeconds: PULSE_WINDOW_SECONDS,
      lightOk: false,
      distanceOk: false,
      chestOk: false,
      stillnessOk: false,
      faceOk: false,
      talkReliable: false,
      guidanceLine: 'Sit in front of the screen so I can see your face and chest.',
    };

    this._resetWarmupState();
    this._resetPulse();
    this._resetRoundCounters();
  }

  _resetPulse() {
    this.pulseAge = Infinity;
    this.lastPacket = null;
    this.heldPulse = null;
    this.reading = true;
  }

  _observePulse(dt, signal) {
    // Rendering a 1 Hz packet at 120 Hz must not change its weight
    // in the calm median, or keep it alive.
    const packet = signal.diagnostics?.groupCounts?.cardioPulseRate;
    const good = getChannelReadiness(signal).pulseReady;
    this.pulseAge += dt;
    this.newPulse = good && (packet == null || packet !== this.lastPacket);
    if (this.newPulse) {
      this.lastPacket = packet;
      this.pulseAge = 0;
      this.heldPulse = signal.pulse.bpm;
    }
    this.reading = !good || this.pulseAge >= 2;
    if (this.reading) this.lastPulseDelta = null;
  }

  _resetWarmupState() {
    this.warmup = {
      active: false,
      done: false,
      stepIndex: 0,
      stepElapsedSec: 0,
      totalElapsedSec: 0,
      totalDurationSec: TUNE_WARMUP_STEPS.reduce((acc, s) => acc + s.durationSec, 0),
      breatheSamples: [],
      holdSamples: [],
      breatheMedian: null,
      holdMedian: null,
      smilePeak: 0,
      talkDetectedCount: 0,
      talkFrames: 0,
      calmTalkHits: 0,
      calmFrames: 0,
      pulseStillSamples: [],
      pulseStillMedian: null,
      pulseStillFirstSec: null,
      pulseStillCleanOkSec: 0,
      calibratedThreshold: null,
    };
  }

  _resetRoundCounters() {
    this.phaseElapsed = 0;
    this.roundElapsed = 0;
    this.pausedWeakSignal = false;
    this.weakSignalHint = '';
    this.chestHint = '';
    this.weakSignalPauseCount = 0;

    // Judging accumulators
    this.breathViolationSec = 0;
    this.smileViolationSec = 0;
    this.talkViolationSec = 0;
    this.pulseViolationSec = 0;
    this.talkWarned = false;
    this.shhSec = 0;
    this.listenPulsePauseSec = 0;
    this.listenBreathOnly = false;

    // Cumulative hold safety tracking (never > 8.0 s!)
    this.currentHoldWindowSec = 0;
    this.maxObservedHoldSec = 0;

    // Bear curiosity during chest listen (1 -> 0 = loses interest)
    this.bearInterest = 1.0;

    // Steam burst trigger
    this.lastExhaleEventTime = -1;

    // Outcome
    this.outcome = null; // 'passed' | 'failed' | null
    this.causeOfLife = '';
    this.holdsSurvived = 0;
    this.staresSurvived = 0;
    this.blinks = 0;
    this.blinkDown = false;
    this.lastBlinkCount = null;
    this.visiting = false;
    this.failedStare = null;
    this.peakPulseDelta = 0;
    this.lastPulseDelta = null;
  }

  _recordEvent(event) {
    this._pendingEvents.push({
      phase: this.phase,
      askedFor: this.getAskedFor(),
      ...event,
    });
  }

  drainEvents() {
    if (this._pendingEvents.length === 0) return [];
    const copy = this._pendingEvents;
    this._pendingEvents = [];
    return copy;
  }

  getActiveBreathThreshold() {
    return this.baseline.breathThreshold ?? this.config.breathActivityThreshold;
  }

  beginStartCheck() {
    this.phase = ROUND_PHASES.START_CHECK;
    this._resetRoundCounters();
    this.practicePart = null;
    this._resetWarmupState();
    this._resetPulse();
    this.baseline = {
      ready: false,
      steadyElapsedSec: 0,
      totalCheckSec: 0,
      pulseWaitSec: 0,
      pulseTimedOut: false,
      breathOnlyMode: false,
      pulseSamples: [],
      breathRateSamples: [],
      breathActivitySamples: [],
      livePulseBpm: null,
      pulseBpm: null,
      breathRateBpm: null,
      calmBreathActivity: null,
      breathThreshold: this.config.breathActivityThreshold,
      thresholdSource: 'default',
      pulseDelaySeconds: PULSE_WINDOW_SECONDS,
      lightOk: false,
      distanceOk: false,
      chestOk: false,
      stillnessOk: false,
      faceOk: false,
      talkReliable: false,
      guidanceLine: 'Sit in front of the screen so I can see your face and chest.',
    };
    this._recordEvent({ type: 'phase_change', phase: this.phase, reason: 'start_check_begin' });
  }

  /**
   * Explicitly opt into breath-only mode after 45 s without a pulse reading.
   * Never invents a pulse BPM (`baseline.pulseBpm` remains null).
   */
  enableBreathOnlyMode() {
    this.baseline.breathOnlyMode = true;
    this.baseline.ready = true;
    this._recordEvent({
      type: 'phase_change',
      phase: this.phase,
      reason: 'breath_only_selected',
    });
  }

  /**
   * Begin the guided tune warm-up (40 s breath/face + 30 s pulse still check).
   */
  beginTuneWarmup() {
    const { calmFrames, calmTalkHits } = this.warmup;
    this._resetWarmupState();
    Object.assign(this.warmup, { calmFrames, calmTalkHits });
    this.warmup.active = true;
    this.phase = ROUND_PHASES.TUNE_WARMUP;
    this.phaseElapsed = 0;
    this.pausedWeakSignal = false;
    this.weakSignalHint = '';
    this.chestHint = '';
    this.practicePart = null;
    this._recordEvent({
      type: 'phase_change',
      phase: this.phase,
      warmupStep: TUNE_WARMUP_STEPS[0].id,
      reason: 'tune_warmup_begin',
    });
  }

  /**
   * Start the bear round (after baseline check / warm-up, or with supplied baseline in tests).
   */
  startRound(overrideBaseline = null) {
    if (overrideBaseline) {
      this.baseline = {
        ...this.baseline,
        ...overrideBaseline,
        ready: true,
      };
      if (
        overrideBaseline.breathThreshold == null &&
        Number.isFinite(overrideBaseline.calmBreathActivity)
      ) {
        this.baseline.breathThreshold = computeBreathThresholdFromCalm(
          overrideBaseline.calmBreathActivity,
        );
        this.baseline.thresholdSource = 'start_check';
      }
    }
    this.practicePart = null;
    this._resetRoundCounters();
    this.phase = this.config.valleySec ? ROUND_PHASES.VALLEY : ROUND_PHASES.APPROACH;
    this._recordEvent({ type: 'phase_change', phase: this.phase, reason: 'round_start' });
  }

  /**
   * Jump directly to a specific bear test part for keyboard practice:
   *   1 = First sniff (SNIFF_1_WARN -> SNIFF_1)
   *   2 = Heartbeat check (CHEST_LISTEN_WARN -> CHEST_LISTEN)
   *   3 = Second sniff (SNIFF_2_WARN -> SNIFF_2)
   * Preserves existing baseline so one lost round does not end a camera test sitting.
   */
  jumpToPracticePart(partNumber) {
    const map = {
      1: ROUND_PHASES.SNIFF_1_WARN,
      2: ROUND_PHASES.CHEST_LISTEN_WARN,
      3: ROUND_PHASES.SNIFF_2_WARN,
    };
    const targetPhase = map[partNumber];
    if (!targetPhase) return false;
    this._resetRoundCounters();
    this.practicePart = partNumber;
    this.phase = targetPhase;
    this._recordEvent({
      type: 'phase_change',
      phase: targetPhase,
      reason: `practice_part_${partNumber}`,
    });
    return true;
  }

  /**
   * Instant retry: return straight to the snow with the existing calm baseline.
   */
  retryRound() {
    this.practicePart = null;
    this._resetRoundCounters();
    this.phase = ROUND_PHASES.APPROACH;
    this._recordEvent({ type: 'phase_change', phase: this.phase, reason: 'instant_retry' });
  }

  returnToConsent() {
    this.resetAll();
  }

  isHoldPhase(phase = this.phase) {
    return phase === ROUND_PHASES.SNIFF_1 || phase === ROUND_PHASES.SNIFF_2;
  }

  isJudgingPhase(phase = this.phase) {
    return (
      phase === ROUND_PHASES.SNIFF_1 ||
      phase === ROUND_PHASES.SNIFF_2 ||
      phase === ROUND_PHASES.CHEST_LISTEN || isStare(phase)
    );
  }

  isActivePlayPhase(phase = this.phase) {
    return (
      phase in VISIT_SECONDS || phase === ROUND_PHASES.VALLEY ||
      phase === ROUND_PHASES.APPROACH ||
      phase === ROUND_PHASES.SNIFF_1_WARN ||
      phase === ROUND_PHASES.SNIFF_1 ||
      phase === ROUND_PHASES.BREATHE_PAUSE_1 ||
      phase === ROUND_PHASES.CHEST_LISTEN_WARN ||
      phase === ROUND_PHASES.CHEST_LISTEN ||
      phase === ROUND_PHASES.BREATHE_PAUSE_2 ||
      phase === ROUND_PHASES.SNIFF_2_WARN ||
      phase === ROUND_PHASES.SNIFF_2
    );
  }

  _triggerFail(causeOfLife, detail = {}) {
    this.outcome = 'failed';
    this.causeOfLife = causeOfLife;
    this._recordEvent({
      type: 'judgement',
      outcome: 'fail',
      phase: this.phase,
      reason: causeOfLife,
      metricValue: detail.metricValue ?? null,
      threshold: detail.threshold ?? null,
    });
    if (isStare(this.phase)) {
      this.failedStare = { phase: this.phase, elapsed: this.phaseElapsed };
      this.phase = VISIT.FLUSTERED;
    } else {
      this.phase = ROUND_PHASES.FAIL_OFFENDED;
    }
    this.phaseElapsed = 0;
    this.pausedWeakSignal = false;
  }

  _enterPhase(nextPhase) {
    // Count survived holds cleanly and log judgement pass.
    if (this.isHoldPhase(this.phase) && !this.isHoldPhase(nextPhase)) {
      this.holdsSurvived += 1;
      this._recordEvent({
        type: 'judgement',
        outcome: 'hold_survived',
        phase: this.phase,
        reason: `Completed ${this.phase} hold cleanly.`,
        metricValue: Math.round(this.currentHoldWindowSec * 100) / 100,
        threshold: MAX_HOLD_SECONDS,
      });
      this.currentHoldWindowSec = 0;
    } else if (this.phase === ROUND_PHASES.CHEST_LISTEN && nextPhase === ROUND_PHASES.BREATHE_PAUSE_2) {
      this._recordEvent({
        type: 'judgement',
        outcome: 'pass',
        phase: this.phase,
        reason: 'Bear lost interest during chest listen.',
        metricValue: this.lastPulseDelta,
        threshold: this.config.pulseHighDeltaBpm,
      });
    }
    if (isStare(nextPhase)) this.blinks = 0;
    this.phase = nextPhase;
    this.phaseElapsed = 0;
    this.breathViolationSec = 0;
    this.smileViolationSec = 0;
    this.talkViolationSec = 0;
    this.pulseViolationSec = 0;
    if (nextPhase === ROUND_PHASES.CHEST_LISTEN) {
      this.bearInterest = 1.0;
      this.listenPulsePauseSec = 0;
      this.listenBreathOnly = false;
    }
    this._recordEvent({ type: 'phase_change', phase: nextPhase, reason: 'transition' });
  }

  _releaseHoldSafelyOnPause() {
    if (!this.isHoldPhase()) return;
    if (this.currentHoldWindowSec >= 4.0) {
      const nextPause =
        this.phase === ROUND_PHASES.SNIFF_1
          ? ROUND_PHASES.BREATHE_PAUSE_1
          : ROUND_PHASES.VICTORY_DEPART;
      this._enterPhase(nextPause);
    } else {
      const warnPhase =
        this.phase === ROUND_PHASES.SNIFF_1
          ? ROUND_PHASES.SNIFF_1_WARN
          : ROUND_PHASES.SNIFF_2_WARN;
      this.phase = warnPhase;
      this.phaseElapsed = 0;
      this.currentHoldWindowSec = 0;
    }
  }

  _enterWeakPause(signal, reasonFallback, threshold = MIN_BREATH_QUALITY_FOR_JUDGING) {
    if (!this.pausedWeakSignal) {
      this.weakSignalPauseCount += 1;
      this._recordEvent({
        type: 'judgement',
        outcome: 'pause_weak',
        phase: this.phase,
        reason: signal.validation?.hint || reasonFallback,
        metricValue: signal.overallQuality ?? 0,
        threshold,
      });
    }
    this.pausedWeakSignal = true;
    this.weakSignalHint = signal.validation?.hint || reasonFallback;
  }

  step(dtSec, signal) {
    const dt = clamp(dtSec, 0, 0.25);
    if (!signal) return this.getSnapshot(null);
    this.shhSec = Math.max(0, this.shhSec - dt);

    if (this.phase === ROUND_PHASES.CONSENT || this.phase === ROUND_PHASES.RESULT) {
      return this.getSnapshot(signal);
    }

    this._observePulse(dt, signal);
    if (this.reading && signal.pulseJudgingReady !== false) {
      signal = { ...signal, pulseJudgingReady: false };
    }

    if (this.phase === ROUND_PHASES.START_CHECK) {
      this._stepStartCheck(dt, signal);
      return this.getSnapshot(signal);
    }

    if (this.phase === ROUND_PHASES.TUNE_WARMUP) {
      this._stepTuneWarmup(dt, signal);
      return this.getSnapshot(signal);
    }

    if (this.phase === ROUND_PHASES.VALLEY) {
      this.phaseElapsed += dt;
      if (this.phaseElapsed >= this.config.valleySec) this._enterPhase(ROUND_PHASES.APPROACH);
      return this.getSnapshot(signal);
    }
    if (this.phase in VISIT_SECONDS) {
      this._stepVisit(dt, signal);
      return this.getSnapshot(signal);
    }

    if (this.phase === ROUND_PHASES.FAIL_OFFENDED) {
      this.phaseElapsed += dt;
      if (this.phaseElapsed >= this.config.failOffendedSec) {
        this.phase = ROUND_PHASES.RESULT;
        this.phaseElapsed = 0;
        this._recordEvent({ type: 'phase_change', phase: this.phase, reason: 'result_failed' });
      }
      return this.getSnapshot(signal);
    }

    if (this.phase === ROUND_PHASES.VICTORY_DEPART) {
      this.pausedWeakSignal = false;
      this.weakSignalHint = '';
      this.phaseElapsed += dt;
      this.roundElapsed += dt;
      if (this.phaseElapsed >= this.config.victoryDepartSec) {
        if (this.config.hasVulture) {
          this.visiting = true;
          this._enterPhase(VISIT.REST);
          return this.getSnapshot(signal);
        }
        this.outcome = 'passed';
        this.causeOfLife = '';
        this.phase = ROUND_PHASES.RESULT;
        this.phaseElapsed = 0;
        this._recordEvent({
          type: 'judgement',
          outcome: 'pass',
          phase: ROUND_PHASES.RESULT,
          reason: 'Survived the bear round.',
          metricValue: Math.round(this.roundElapsed * 100) / 100,
          threshold: null,
        });
      }
      return this.getSnapshot(signal);
    }

    // Channel-aware readiness during active play:
    // - Full signal loss (!faceReady): pauses all judging and movement.
    // - Chest-only loss (faceReady && !breathReady):
    //     * Face signals STILL judge during inspection!
    //     * Heartbeat check & non-hold transit phases do NOT pause.
    //     * Breath-hold judging pauses safely without failing on breath.
    const { breathReady, faceReady } = getChannelReadiness(signal);

    if (this.isActivePlayPhase() && !faceReady) {
      this._enterWeakPause(signal, 'Signal weak. Hold still in even front light.');
      this.chestHint = '';
      this.breathViolationSec = 0;
      this.smileViolationSec = 0;
      this.talkViolationSec = 0;
      this.pulseViolationSec = 0;
      this._releaseHoldSafelyOnPause();
      return this.getSnapshot(signal);
    }

    if (this.phase === ROUND_PHASES.CHEST_LISTEN && this.reading && !this.baseline.breathOnlyMode &&
        !this.listenBreathOnly && this.pulseAge >= PULSE_PAUSE_SEC - 1e-8) {
      this.pulseViolationSec = 0;
      this.listenPulsePauseSec += dt;
      if (this.listenPulsePauseSec >= this.config.listenPulsePauseCapSec) {
        // ponytail: waiting longer only frustrates; this listen goes on by breath only.
        this.listenBreathOnly = true;
        this._recordEvent({ type: 'listen_breath_only', phase: this.phase, reason: 'pulse_wait_cap' });
      }
      this._enterWeakPause({ ...signal, validation: {} }, 'Keep your head still. The bear is waiting for a pulse.', 60);
      return this.getSnapshot(signal);
    }

    // Track chest-only hint (non-blocking during face-only / transit phases).
    this.chestHint = !breathReady
      ? signal.validation?.hint || 'Move back a little: I must see your chest.'
      : '';

    const needsBreathNow =
      this.phase === ROUND_PHASES.SNIFF_1_WARN ||
      this.phase === ROUND_PHASES.SNIFF_1 ||
      this.phase === ROUND_PHASES.SNIFF_2_WARN ||
      this.phase === ROUND_PHASES.SNIFF_2;

    if (needsBreathNow && !breathReady) {
      // Where only the chest is lost, face signals STILL judge!
      if (this._checkFaceGiveaways(dt, signal)) {
        return this.getSnapshot(signal);
      }
      this._enterWeakPause(signal, 'Move back a little: I must see your chest.');
      this.breathViolationSec = 0;
      this._releaseHoldSafelyOnPause();
      return this.getSnapshot(signal);
    }

    this.pausedWeakSignal = false;
    this.weakSignalHint = '';
    this.phaseElapsed += dt;
    this.roundElapsed += dt;

    if (breathReady && signal.breath?.exhaling) {
      this.lastExhaleEventTime = this.roundElapsed;
    }

    // Track pulse delta against player's own calm baseline.
    if (isPulseReadingValid({ signal, baseline: this.baseline })) {
      this.lastPulseDelta = Math.round(signal.pulse.bpm - this.baseline.pulseBpm);
      if (this.lastPulseDelta > this.peakPulseDelta) {
        this.peakPulseDelta = this.lastPulseDelta;
      }
    } else {
      this.lastPulseDelta = null;
    }

    switch (this.phase) {
      case ROUND_PHASES.APPROACH:
        if (this.phaseElapsed >= this.config.approachSec) {
          this._enterPhase(ROUND_PHASES.SNIFF_1_WARN);
        }
        break;

      case ROUND_PHASES.SNIFF_1_WARN:
        if (this.phaseElapsed >= this.config.sniffWarnSec) {
          this._enterPhase(ROUND_PHASES.SNIFF_1);
        }
        break;

      case ROUND_PHASES.SNIFF_1:
        this._stepHoldSniff(dt, signal, this.config.sniff1HoldSec, ROUND_PHASES.BREATHE_PAUSE_1);
        break;

      case ROUND_PHASES.BREATHE_PAUSE_1:
        if (this.phaseElapsed >= this.config.breathePause1Sec) {
          this._enterPhase(ROUND_PHASES.CHEST_LISTEN_WARN);
        }
        break;

      case ROUND_PHASES.CHEST_LISTEN_WARN:
        if (this.phaseElapsed >= this.config.chestListenWarnSec) {
          this._enterPhase(ROUND_PHASES.CHEST_LISTEN);
        }
        break;

      case ROUND_PHASES.CHEST_LISTEN:
        this._stepChestListen(dt, signal);
        break;

      case ROUND_PHASES.BREATHE_PAUSE_2:
        if (this.phaseElapsed >= this.config.breathePause2Sec) {
          this._enterPhase(ROUND_PHASES.SNIFF_2_WARN);
        }
        break;

      case ROUND_PHASES.SNIFF_2_WARN:
        if (this.phaseElapsed >= this.config.sniffWarnSec) {
          this._enterPhase(ROUND_PHASES.SNIFF_2);
        }
        break;

      case ROUND_PHASES.SNIFF_2:
        this._stepHoldSniff(dt, signal, this.config.sniff2HoldSec, ROUND_PHASES.VICTORY_DEPART);
        break;

      default:
        break;
    }

    return this.getSnapshot(signal);
  }

  _stepVisit(dt, signal) {
    const blink = signal.face?.blink;
    const stare = isStare(this.phase);
    // Always consume edges, even during a rest or a weak reading.
    const count = blink?.count;
    const edges = count == null ? Number(Boolean(blink?.detected && !this.blinkDown))
      : Math.max(0, count - (this.lastBlinkCount ?? count));
    this.lastBlinkCount = count;
    this.blinkDown = Boolean(blink?.detected);
    if (stare && (!getChannelReadiness(signal).faceReady || !blink?.stable || !(blink.quality >= 60))) {
      this._enterWeakPause({ ...signal, validation: {} }, 'Blink freely. Look straight at the camera.', 60);
      return;
    }
    this.pausedWeakSignal = false;
    this.weakSignalHint = '';
    this.chestHint = '';
    this.phaseElapsed += dt;
    if (this.phase !== VISIT.FLUSTERED) this.roundElapsed += dt;
    if (stare && edges) {
      this.blinks += edges;
      if (this.blinks > 1) {
        this._triggerFail('blinked twice at the eagle.', { metricValue: this.blinks, threshold: 1 });
        return;
      }
      this._recordEvent({ type: 'judgement', outcome: 'forgiven', reason: 'Third eyelid.' });
    }
    if (this.phaseElapsed + 1e-8 < VISIT_SECONDS[this.phase]) return;
    if (stare) {
      this.staresSurvived++;
      this._recordEvent({ type: 'judgement', outcome: 'pass', reason: 'Survived the stare.' });
    }
    switch (this.phase) {
      case VISIT.REST: return this._enterPhase(VISIT.LAND);
      case VISIT.LAND: return this._enterPhase(VISIT.STARE_1);
      case VISIT.STARE_1: return this._enterPhase(VISIT.BLINK_BREAK);
      case VISIT.BLINK_BREAK: return this._enterPhase(VISIT.STARE_2);
      case VISIT.STARE_2: return this._enterPhase(VISIT.FLY);
      case VISIT.FLY: this.outcome = 'passed'; break;
    }
    this._enterPhase(ROUND_PHASES.RESULT);
  }

  _stepStartCheck(dt, signal) {
    const val = signal.validation || {};
    const { breathReady, faceReady } = getChannelReadiness(signal);

    this.baseline.lightOk = Boolean(val.lightOk);
    this.baseline.distanceOk = Boolean(val.distanceOk);
    this.baseline.chestOk = val.chestOk !== undefined ? Boolean(val.chestOk) : Boolean(val.distanceOk);
    this.baseline.stillnessOk = Boolean(val.stillnessOk);
    this.baseline.faceOk = Boolean(val.faceOk);
    this.baseline.totalCheckSec += dt;

    this.baseline.livePulseBpm = this.heldPulse;
    // Calm frames for the talk calibration: any talk hit here is a false one.
    if (faceReady) {
      this.warmup.calmFrames += 1;
      if (signal.face?.talk?.detected) this.warmup.calmTalkHits += 1;
    }
    if (this.newPulse && val.stillnessOk !== false && !signal.face?.talk?.detected) {
      this.baseline.pulseSamples.push(signal.pulse.bpm);
      this.baseline.pulseBpm = median(this.baseline.pulseSamples);
      this.baseline.pulseTimedOut = false;
    }

    // Wait timer for the 45-second breath-only fallback (never unlocks normal start without a pulse).
    if (this.baseline.pulseBpm === null) {
      this.baseline.pulseWaitSec += dt;
      if (this.baseline.pulseWaitSec >= this.config.startCheckPulseFallbackSec) {
        this.baseline.pulseTimedOut = true;
      }
    } else {
      this.baseline.pulseTimedOut = false;
    }

    // Collect breath baseline & steady timer when both chest and face are ready.
    if (breathReady && faceReady) {
      this.baseline.steadyElapsedSec += dt;
      if (
        signal.breath?.rateBpm != null &&
        signal.breath.rateBpm > 0 &&
        signal.breath.quality >= MIN_BREATH_QUALITY_FOR_JUDGING
      ) {
        this.baseline.breathRateSamples.push(signal.breath.rateBpm);
        if (this.baseline.breathRateSamples.length > 180) this.baseline.breathRateSamples.shift();
        this.baseline.breathRateBpm = median(this.baseline.breathRateSamples);
      }
      if (
        Number.isFinite(signal.breath?.activity) &&
        signal.breath.quality >= MIN_BREATH_QUALITY_FOR_JUDGING
      ) {
        this.baseline.breathActivitySamples.push(signal.breath.activity);
        if (this.baseline.breathActivitySamples.length > 240) {
          this.baseline.breathActivitySamples.shift();
        }
        const calmAct = median(this.baseline.breathActivitySamples);
        this.baseline.calmBreathActivity =
          calmAct !== null ? Math.round(calmAct * 1000) / 1000 : null;
        if (this.baseline.breathActivitySamples.length >= 12 && calmAct !== null) {
          this.baseline.breathThreshold = computeBreathThresholdFromCalm(calmAct);
          this.baseline.thresholdSource = 'start_check';
        }
      }
    } else {
      this.baseline.steadyElapsedSec = Math.max(0, this.baseline.steadyElapsedSec - dt * 0.4);
    }

    const steadyDone = this.baseline.steadyElapsedSec >= this.config.startCheckMinSteadySec;
    const hasPulse = this.baseline.pulseBpm !== null;

    // Truthful gate: NEVER start the bear until pulse has really been read,
    // UNLESS the player explicitly chose breath-only mode after 45 s.
    this.baseline.ready = Boolean(
      breathReady && faceReady && steadyDone && (hasPulse || this.baseline.breathOnlyMode),
    );

    // One plain guidance line at a time.
    if (!val.ok) {
      this.baseline.guidanceLine = val.hint || 'Hold still in even front light.';
    } else if (!breathReady || !faceReady) {
      this.baseline.guidanceLine = 'Breathe calmly while your chest reading settles.';
    } else if (!hasPulse && !this.baseline.breathOnlyMode) {
      if (this.baseline.pulseTimedOut) {
        this.baseline.guidanceLine =
          'No pulse reading after 45 s. Add even front light and stay still, or play with breath only.';
      } else {
        this.baseline.guidanceLine = `Good position. Sit still while I read your pulse (${Math.floor(this.baseline.pulseWaitSec)} s).`;
      }
    } else if (!steadyDone) {
      this.baseline.guidanceLine = hasPulse
        ? `Pulse ${Math.round(this.baseline.pulseBpm)} bpm read. Hold steady for a moment.`
        : 'Hold steady to lock your breath baseline.';
    } else {
      this.baseline.guidanceLine = hasPulse
        ? `Ready. Calm pulse ${Math.round(this.baseline.pulseBpm)} bpm.`
        : 'Ready for breath-only play.';
    }
  }

  _stepTuneWarmup(dt, signal) {
    if (this.warmup.done) return;

    const step = TUNE_WARMUP_STEPS[this.warmup.stepIndex];
    if (!step) {
      this.warmup.done = true;
      return;
    }

    const { breathReady, faceReady } = getChannelReadiness(signal);
    const needsBreath = step.kind === 'breathe' || step.kind === 'hold';
    const stepReady = needsBreath ? breathReady && faceReady : faceReady;

    if (!stepReady) {
      this._enterWeakPause(
        signal,
        needsBreath
          ? 'Move back a little: I must see your chest.'
          : 'Signal weak. Hold still in even front light.',
      );
      this.chestHint = '';
      return;
    }

    this.pausedWeakSignal = false;
    this.weakSignalHint = '';
    this.chestHint =
      !breathReady && !needsBreath
        ? signal.validation?.hint || 'Tip: move back slightly so your chest stays in view.'
        : '';

    this.warmup.stepElapsedSec += dt;
    this.warmup.totalElapsedSec += dt;
    this.phaseElapsed = this.warmup.stepElapsedSec;

    if (step.kind === 'breathe' || step.kind === 'hold') {
      this.warmup.calmFrames += 1;
      if (signal.face?.talk?.detected) this.warmup.calmTalkHits += 1;
    }

    const settledInStep = this.warmup.stepElapsedSec >= (step.kind === 'hold' ? HOLD_GRACE_SEC : 1);
    const calmPulse = this.newPulse && signal.validation?.stillnessOk !== false && !signal.face?.talk?.detected;
    if (step.kind === 'breathe' && settledInStep && Number.isFinite(signal.breath?.activity)) {
      this.warmup.breatheSamples.push(signal.breath.activity);
    } else if (step.kind === 'hold' && settledInStep && Number.isFinite(signal.breath?.activity)) {
      this.warmup.holdSamples.push(signal.breath.activity);
    } else if (step.kind === 'smile' && Number.isFinite(signal.face?.smile?.score)) {
      if (signal.face.smile.score > this.warmup.smilePeak) {
        this.warmup.smilePeak = Math.round(signal.face.smile.score * 1000) / 1000;
      }
    } else if (step.kind === 'talk') {
      this.warmup.talkFrames += 1;
      if (signal.face?.talk?.detected) this.warmup.talkDetectedCount += 1;
    } else if (step.kind === 'pulse_still') {
      if (signal.validation?.ok) {
        this.warmup.pulseStillCleanOkSec += dt;
      }
      if (calmPulse) {
        this.warmup.pulseStillSamples.push(signal.pulse.bpm);
        if (this.warmup.pulseStillFirstSec === null) {
          this.warmup.pulseStillFirstSec = Math.round(this.warmup.stepElapsedSec * 10) / 10;
        }
        const med = median(this.warmup.pulseStillSamples);
        this.warmup.pulseStillMedian = med !== null ? Math.round(med) : null;
      }
    }

    // Refine calm pulse baseline during calm breathing & the 30 s pulse-still step.
    if (
      (step.kind === 'breathe' || step.kind === 'pulse_still') &&
      calmPulse
    ) {
      this.baseline.pulseSamples.push(signal.pulse.bpm);
      if (this.baseline.pulseSamples.length > 360) this.baseline.pulseSamples.shift();
      this.baseline.pulseBpm = median(this.baseline.pulseSamples);
      this.baseline.livePulseBpm = Math.round(signal.pulse.bpm);
      if (this.baseline.breathOnlyMode) {
        // Real pulse arrived during warm-up — leave breath-only fallback honestly.
        this.baseline.breathOnlyMode = false;
      }
    }

    if (this.warmup.stepElapsedSec >= step.durationSec) {
      // Calibrate breath threshold immediately after hold_2 so user sees it during smile/talk/pulse_still.
      if (step.id === 'hold_2') {
        this._finalizeBreathCalibrationFromWarmup();
      }

      this.warmup.stepIndex += 1;
      this.warmup.stepElapsedSec = 0;

      if (this.warmup.stepIndex >= TUNE_WARMUP_STEPS.length) {
        this.warmup.done = true;
        this.warmup.active = false;
        this._finalizeBreathCalibrationFromWarmup();
        this.baseline.ready = true;
        this._recordEvent({
          type: 'warmup_complete',
          phase: this.phase,
          reason: `Calibrated breath threshold=${this.warmup.calibratedThreshold} from breathe=${this.warmup.breatheMedian}, hold=${this.warmup.holdMedian}; pulseStill=${this.warmup.pulseStillMedian ?? 'none'}.`,
          metricValue: this.warmup.breatheMedian,
          threshold: this.warmup.calibratedThreshold,
        });
      } else {
        this._recordEvent({
          type: 'phase_change',
          phase: this.phase,
          warmupStep: TUNE_WARMUP_STEPS[this.warmup.stepIndex].id,
          reason: `warmup_step:${TUNE_WARMUP_STEPS[this.warmup.stepIndex].id}`,
        });
      }
    }
  }

  _finalizeBreathCalibrationFromWarmup() {
    const bMed = median(this.warmup.breatheSamples);
    const hMed = median(this.warmup.holdSamples);
    this.warmup.breatheMedian = bMed !== null ? Math.round(bMed * 1000) / 1000 : null;
    this.warmup.holdMedian = hMed !== null ? Math.round(hMed * 1000) / 1000 : null;
    const calThreshold = computeBreathThresholdFromWarmup(
      this.warmup.breatheSamples,
      this.warmup.holdSamples,
    );
    this.warmup.calibratedThreshold = calThreshold;
    this.baseline.breathThreshold = calThreshold;
    this.baseline.calmBreathActivity = this.warmup.breatheMedian;
    this.baseline.thresholdSource = 'tune_warmup';
    this.baseline.talkReliable = talkCalibration({
      talkHits: this.warmup.talkDetectedCount,
      talkFrames: this.warmup.talkFrames,
      calmHits: this.warmup.calmTalkHits,
      calmFrames: this.warmup.calmFrames,
    }).reliable;
  }

  _stepHoldSniff(dt, signal, plannedDurationSec, nextPhase) {
    const safeCap = Math.min(plannedDurationSec, MAX_HOLD_SECONDS);
    this.currentHoldWindowSec = Math.min(this.currentHoldWindowSec + dt, MAX_HOLD_SECONDS);
    if (this.currentHoldWindowSec > this.maxObservedHoldSec) {
      this.maxObservedHoldSec = this.currentHoldWindowSec;
    }

    // Hard safety cap: never ask for > 8.0 s hold.
    if (this.currentHoldWindowSec >= MAX_HOLD_SECONDS || this.phaseElapsed + 1e-8 >= safeCap) {
      this._enterPhase(nextPhase);
      return;
    }

    const threshold = this.getActiveBreathThreshold();
    const activity = signal.breath?.activity ?? 0;

    // Do not integrate any part of the window that predates the hold.
    const observed = Math.min(dt, Math.max(0, this.phaseElapsed - HOLD_GRACE_SEC));
    if (activity >= threshold * this.config.breathFailMargin) {
      this.breathViolationSec += observed;
      if (this.breathViolationSec >= this.config.breathFailSustainSec - 1e-9) {
        this._triggerFail('breathed on the bear.', {
          metricValue: Math.round(activity * 1000) / 1000,
          threshold,
        });
        return;
      }
    } else if (activity < threshold) {
      this.breathViolationSec = 0;
    }

    this._checkFaceGiveaways(dt, signal);
  }

  _stepChestListen(dt, signal) {
    let drainRate = 1.0 / this.config.chestListenBaseSec;

    const pulseReady = isPulseReadingValid({ signal, baseline: this.baseline });

    if (pulseReady) {
      const delta = signal.pulse.bpm - this.baseline.pulseBpm;
      if (delta <= 0) {
        drainRate *= 1.55;
        this.pulseViolationSec = Math.max(0, this.pulseViolationSec - dt);
      } else if (delta <= this.config.pulseCalmDeltaBpm) {
        drainRate *= 1.05;
        this.pulseViolationSec = Math.max(0, this.pulseViolationSec - dt);
      } else if (delta < this.config.pulseHighDeltaBpm) {
        drainRate *= 0.55;
        this.pulseViolationSec = Math.max(0, this.pulseViolationSec - dt * 0.5);
      } else {
        drainRate *= 0.25;
        this.pulseViolationSec += dt;
        if (this.pulseViolationSec >= this.config.pulseFailSustainSec) {
          this._triggerFail('heart gave you away.', {
            metricValue: Math.round(delta),
            threshold: this.config.pulseHighDeltaBpm,
          });
          return;
        }
      }
    } else if (!this.baseline.breathOnlyMode && !this.listenBreathOnly) {
      // Wait for new evidence. No interest drain or accumulated penalty.
      this.pulseViolationSec = 0;
      return;
    } else {
      drainRate *= 0.95;
      this.pulseViolationSec = 0;
    }

    if (this._checkFaceGiveaways(dt, signal)) return;

    this.bearInterest = clamp(this.bearInterest - drainRate * dt, 0, 1);
    if (this.bearInterest <= 0) {
      this._enterPhase(ROUND_PHASES.BREATHE_PAUSE_2);
    }
  }

  _checkFaceGiveaways(dt, signal) {
    const face = signal.face;
    if (!face) return false;

    if (face.smile?.detected && face.smile.quality >= 50) {
      this.smileViolationSec += dt;
      if (this.smileViolationSec >= this.config.faceFailSustainSec) {
        this._triggerFail('smiled at the bear.', {
          metricValue: face.smile.score ?? 1,
          threshold: 0.55,
        });
        return true;
      }
    } else {
      this.smileViolationSec = Math.max(0, this.smileViolationSec - dt * 1.5);
    }

    if (face.talk?.detected && face.talk.quality >= 50) {
      this.talkViolationSec += dt;
      if (this.talkViolationSec >= this.config.talkFailSustainSec - 1e-9) {
        this.talkViolationSec = 0;
        // Unreliable talk detection never fails; the first real talk only warns.
        if (this.baseline.talkReliable && this.talkWarned) {
          this._triggerFail('talked to the bear.', {
            metricValue: 1,
            threshold: 1,
          });
          return true;
        }
        this.talkWarned = true;
        this.shhSec = this.config.shhShowSec;
        this._recordEvent({ type: 'warning', phase: this.phase, reason: 'shh_talk' });
      }
    } else {
      this.talkViolationSec = 0;
    }

    return false;
  }

  getAskedFor() {
    if (this.pausedWeakSignal) return 'paused_weak_signal';
    if (this.phase in VISIT_SECONDS) return isStare(this.phase) ? 'do_not_blink' : 'blink_now';
    if (this.phase === ROUND_PHASES.TUNE_WARMUP) {
      if (this.warmup.done) return 'warmup_complete';
      const step = TUNE_WARMUP_STEPS[this.warmup.stepIndex];
      return step ? step.askedFor : 'warmup_complete';
    }
    switch (this.phase) {
      case ROUND_PHASES.CONSENT:
        return 'consent';
      case ROUND_PHASES.START_CHECK:
        return 'breathe_normally';
      case ROUND_PHASES.APPROACH:
        return 'breathe_normally';
      case ROUND_PHASES.SNIFF_1_WARN:
      case ROUND_PHASES.SNIFF_2_WARN:
        return 'prepare_hold_breath';
      case ROUND_PHASES.SNIFF_1:
      case ROUND_PHASES.SNIFF_2:
        return 'hold_breath';
      case ROUND_PHASES.BREATHE_PAUSE_1:
      case ROUND_PHASES.BREATHE_PAUSE_2:
        return 'breathe_now';
      case ROUND_PHASES.CHEST_LISTEN_WARN:
      case ROUND_PHASES.CHEST_LISTEN:
        return 'stay_calm_pulse';
      case ROUND_PHASES.VICTORY_DEPART:
        return 'breathe_freely';
      case ROUND_PHASES.FAIL_OFFENDED:
        return 'caught_alive';
      case ROUND_PHASES.RESULT:
        return 'result';
      default:
        return 'idle';
    }
  }

  getPromptInfo() {
    if (this.pausedWeakSignal) {
      return {
        tone: 'warn',
        headline: 'SIGNAL WEAK — PAUSED',
        subline: this.weakSignalHint || 'Hold still in even light. Breathe while signal returns.',
        holdRemainingSec: null,
        holdMaxSec: null,
      };
    }

    if (this.phase in VISIT_SECONDS) return visitPrompt(this.phase, this.phaseElapsed, this.blinks > 0);
    const chestSuffix = this.chestHint ? ` (${this.chestHint})` : '';
    const breathOnly = this.baseline.breathOnlyMode && this.baseline.pulseBpm === null;

    switch (this.phase) {
      case ROUND_PHASES.APPROACH:
        return {
          tone: 'calm',
          headline: 'A BEAR IS COMING — BREATHE NORMALLY',
          subline: `Lie still in the snow. Wait for the sniff.${chestSuffix}`,
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.SNIFF_1_WARN:
      case ROUND_PHASES.SNIFF_2_WARN:
        return {
          tone: 'alert',
          headline: 'GET READY',
          subline: 'Breathe in gently. Hold when the bar appears.',
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.SNIFF_1: {
        const cap = Math.min(this.config.sniff1HoldSec, MAX_HOLD_SECONDS);
        const rem = Math.max(0, cap - this.phaseElapsed);
        return {
          tone: 'hold',
          headline: 'HOLD BREATH',
          subline: `Bear sniffing close — ${rem.toFixed(1)} s left`,
          holdRemainingSec: rem,
          holdMaxSec: cap,
        };
      }
      case ROUND_PHASES.SNIFF_2: {
        const cap = Math.min(this.config.sniff2HoldSec, MAX_HOLD_SECONDS);
        const rem = Math.max(0, cap - this.phaseElapsed);
        return {
          tone: 'hold',
          headline: 'HOLD BREATH',
          subline: `Last close sniff — ${rem.toFixed(1)} s left`,
          holdRemainingSec: rem,
          holdMaxSec: cap,
        };
      }
      case ROUND_PHASES.BREATHE_PAUSE_1:
        return {
          tone: 'breathe',
          headline: 'BREATHE NOW',
          subline: `The bear stepped back. Take calm breaths.${chestSuffix}`,
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.BREATHE_PAUSE_2:
        return {
          tone: 'breathe',
          headline: 'BREATHE NOW',
          subline: `Take calm breaths before one last sniff.${chestSuffix}`,
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.CHEST_LISTEN_WARN:
        return {
          tone: 'pulse',
          headline: breathOnly
            ? 'EAR ON YOUR CHEST — STAY STILL (BREATH ONLY)'
            : 'EAR ON YOUR CHEST — STAY CALM',
          subline: breathOnly
            ? 'No pulse baseline active. Stay still and do not smile or talk.'
            : 'Keep your head still. Breathe softly.',
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.CHEST_LISTEN:
        return {
          tone: 'pulse',
          headline: breathOnly
            ? 'HEARTBEAT CHECK — BREATH-ONLY MODE'
            : 'HEARTBEAT CHECK — STAY CALM',
          subline: breathOnly
            ? 'No pulse baseline active. Breathe softly and keep a straight face.'
            : 'Keep your head still. A calmer pulse makes it leave sooner.',
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.VICTORY_DEPART:
        return {
          tone: 'breathe',
          headline: 'THE BEAR BOUGHT IT',
          subline: 'Breathe freely. It is wandering off.',
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.FAIL_OFFENDED:
        return {
          tone: 'fail',
          headline: 'CAUGHT ALIVE',
          subline: `Cause of life: ${this.causeOfLife}`,
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      default:
        return {
          tone: 'calm',
          headline: '',
          subline: '',
          holdRemainingSec: null,
          holdMaxSec: null,
        };
    }
  }

  getSnapshot(signal) {
    const prompt = this.getPromptInfo();
    const waitingForPulse = !this.baseline.breathOnlyMode && !this.listenBreathOnly && this.reading &&
      (this.phase === ROUND_PHASES.CHEST_LISTEN_WARN || this.phase === ROUND_PHASES.CHEST_LISTEN);
    if (waitingForPulse && getChannelReadiness(signal).faceReady) {
      prompt.headline = this.heldPulse == null ? 'No pulse reading' : this.pausedWeakSignal ? 'Reading paused' : 'Reading…';
      prompt.subline = 'Keep your head still. Breathe freely. The bear will wait.';
    }
    const currentWarmupStep =
      this.phase === ROUND_PHASES.TUNE_WARMUP && !this.warmup.done
        ? TUNE_WARMUP_STEPS[this.warmup.stepIndex] ?? null
        : null;

    return {
      phase: this.phase,
      phaseElapsed: this.phaseElapsed,
      roundElapsed: this.roundElapsed,
      deadDurationText: formatDeadDuration(this.roundElapsed),
      askedFor: this.getAskedFor(),
      pausedWeakSignal: this.pausedWeakSignal,
      weakSignalHint: this.weakSignalHint,
      chestHint: this.chestHint,
      weakSignalPauseCount: this.weakSignalPauseCount,
      practicePart: this.practicePart,
      baseline: {
        ready: this.baseline.ready,
        steadyProgress: clamp(this.baseline.steadyElapsedSec / this.config.startCheckMinSteadySec, 0, 1),
        pulseWaitSec: Math.round(this.baseline.pulseWaitSec * 10) / 10,
        pulseFallbackSec: this.config.startCheckPulseFallbackSec,
        pulseTimedOut: this.baseline.pulseTimedOut,
        canOfferBreathOnly: Boolean(
          this.baseline.pulseTimedOut &&
            this.baseline.pulseBpm === null &&
            !this.baseline.breathOnlyMode,
        ),
        breathOnlyMode: this.baseline.breathOnlyMode,
        livePulseBpm: this.baseline.livePulseBpm,
        pulseBpm: this.baseline.pulseBpm !== null ? Math.round(this.baseline.pulseBpm) : null,
        breathRateBpm:
          this.baseline.breathRateBpm !== null
            ? Math.round(this.baseline.breathRateBpm * 10) / 10
            : null,
        calmBreathActivity: this.baseline.calmBreathActivity,
        breathThreshold: this.getActiveBreathThreshold(),
        thresholdSource: this.baseline.thresholdSource,
        pulseDelaySeconds: PULSE_WINDOW_SECONDS,
        lightOk: this.baseline.lightOk,
        distanceOk: this.baseline.distanceOk,
        chestOk: this.baseline.chestOk,
        stillnessOk: this.baseline.stillnessOk,
        faceOk: this.baseline.faceOk,
        guidanceLine: this.baseline.guidanceLine,
      },
      warmup: {
        active: this.warmup.active,
        done: this.warmup.done,
        stepIndex: this.warmup.stepIndex,
        stepCount: TUNE_WARMUP_STEPS.length,
        step: currentWarmupStep,
        stepElapsedSec: this.warmup.stepElapsedSec,
        stepRemainingSec: currentWarmupStep
          ? Math.max(0, currentWarmupStep.durationSec - this.warmup.stepElapsedSec)
          : 0,
        totalElapsedSec: this.warmup.totalElapsedSec,
        totalDurationSec: this.warmup.totalDurationSec,
        breatheMedian: this.warmup.breatheMedian,
        holdMedian: this.warmup.holdMedian,
        smilePeak: this.warmup.smilePeak,
        talkDetectedCount: this.warmup.talkDetectedCount,
        pulseStillMedian: this.warmup.pulseStillMedian,
        pulseStillFirstSec: this.warmup.pulseStillFirstSec,
        pulseStillCleanOkSec: Math.round(this.warmup.pulseStillCleanOkSec * 10) / 10,
        calibratedThreshold: this.warmup.calibratedThreshold,
      },
      bearInterest: this.bearInterest,
      breathDanger: clamp(this.breathViolationSec / this.config.breathFailSustainSec, 0, 1),
      pulseDanger: clamp(this.pulseViolationSec / this.config.pulseFailSustainSec, 0, 1),
      currentHoldWindowSec: this.currentHoldWindowSec,
      maxObservedHoldSec: this.maxObservedHoldSec,
      holdsSurvived: this.holdsSurvived,
      visiting: this.visiting,
      blinks: this.blinks,
      failedStare: this.failedStare,
      staresSurvived: this.staresSurvived,
      waitingForPulse,
      shh: this.shhSec > 0,
      talkReliable: this.baseline.talkReliable,
      listenBreathOnly: this.listenBreathOnly,
      reading: this.reading,
      displayPulse: this.baseline.breathOnlyMode ? null : this.heldPulse,
      outcome: this.outcome,
      causeOfLife: this.causeOfLife,
      lastPulseDelta: this.lastPulseDelta,
      peakPulseDelta: this.peakPulseDelta,
      prompt,
      signal,
    };
  }
}

function median(values) {
  if (!values || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}
