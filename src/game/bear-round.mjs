/**
 * Play Dead — Bear Round, Start Check, and Tune Warm-Up state machine.
 *
 * Pure, deterministic, host-steppable module (no DOM or Three.js dependencies).
 * Consumes only SignalFrame objects and NEVER branches on `signal.source`.
 */

import { PULSE_WINDOW_SECONDS, clamp } from '../signal/signal-types.mjs';

export const MAX_HOLD_SECONDS = 8.0;

export const ROUND_PHASES = Object.freeze({
  CONSENT: 'consent',
  START_CHECK: 'start_check',
  TUNE_WARMUP: 'tune_warmup',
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
 * Guided 40-second warm-up used in tune mode to measure a person's own
 * breathing, breath hold, smile, and talking signals before the bear round.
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
]);

export const DEFAULT_CONFIG = Object.freeze({
  // Start check calibration requirements
  startCheckMinSteadySec: 3.0,
  startCheckPulseWaitCapSec: 15.0,

  // Phase durations (every hold strictly <= MAX_HOLD_SECONDS = 8.0)
  approachSec: 4.5,
  sniffWarnSec: 1.3,
  sniff1HoldSec: 5.5,
  breathePause1Sec: 6.0,
  chestListenWarnSec: 1.4,
  chestListenBaseSec: 10.0,
  breathePause2Sec: 5.5,
  sniff2HoldSec: 7.0,
  victoryDepartSec: 3.0,
  failOffendedSec: 2.2,

  // Judging thresholds (breathActivityThreshold is calibrated from player's own calm breath)
  breathActivityThreshold: 0.42,
  breathFailSustainSec: 0.35,
  faceFailSustainSec: 0.45,
  pulseHighDeltaBpm: 15,
  pulseCalmDeltaBpm: 8,
  pulseFailSustainSec: 3.0,
});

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
    this.weakSignalPauseCount = 0;
    this._pendingEvents = [];

    // Start-check baseline calibration
    this.baseline = {
      ready: false,
      steadyElapsedSec: 0,
      totalCheckSec: 0,
      pulseSamples: [],
      breathRateSamples: [],
      breathActivitySamples: [],
      pulseBpm: null,
      breathRateBpm: null,
      calmBreathActivity: null,
      breathThreshold: this.config.breathActivityThreshold,
      thresholdSource: 'default', // 'default' | 'start_check' | 'tune_warmup'
      pulseDelaySeconds: PULSE_WINDOW_SECONDS,
      lightOk: false,
      distanceOk: false,
      stillnessOk: false,
      faceOk: false,
    };

    this._resetWarmupState();
    this._resetRoundCounters();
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
      calibratedThreshold: null,
    };
  }

  _resetRoundCounters() {
    this.phaseElapsed = 0;
    this.roundElapsed = 0;
    this.pausedWeakSignal = false;
    this.weakSignalHint = '';
    this.weakSignalPauseCount = 0;

    // Judging accumulators
    this.breathViolationSec = 0;
    this.smileViolationSec = 0;
    this.talkViolationSec = 0;
    this.pulseViolationSec = 0;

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
    this.phaseElapsed = 0;
    this.pausedWeakSignal = false;
    this.weakSignalHint = '';
    this._resetWarmupState();
    this.baseline = {
      ready: false,
      steadyElapsedSec: 0,
      totalCheckSec: 0,
      pulseSamples: [],
      breathRateSamples: [],
      breathActivitySamples: [],
      pulseBpm: null,
      breathRateBpm: null,
      calmBreathActivity: null,
      breathThreshold: this.config.breathActivityThreshold,
      thresholdSource: 'default',
      pulseDelaySeconds: PULSE_WINDOW_SECONDS,
      lightOk: false,
      distanceOk: false,
      stillnessOk: false,
      faceOk: false,
    };
    this._recordEvent({ type: 'phase_change', phase: this.phase, reason: 'start_check_begin' });
  }

  /**
   * Begin the 40-second guided tune warm-up before the bear round.
   */
  beginTuneWarmup() {
    this._resetWarmupState();
    this.warmup.active = true;
    this.phase = ROUND_PHASES.TUNE_WARMUP;
    this.phaseElapsed = 0;
    this.pausedWeakSignal = false;
    this.weakSignalHint = '';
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
    this._resetRoundCounters();
    this.phase = ROUND_PHASES.APPROACH;
    this._recordEvent({ type: 'phase_change', phase: this.phase, reason: 'round_start' });
  }

  /**
   * Instant retry: return straight to the snow with the existing calm baseline.
   */
  retryRound() {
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
      phase === ROUND_PHASES.CHEST_LISTEN
    );
  }

  isActivePlayPhase(phase = this.phase) {
    return (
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
    this.phase = ROUND_PHASES.FAIL_OFFENDED;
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
    this.phase = nextPhase;
    this.phaseElapsed = 0;
    this.breathViolationSec = 0;
    this.smileViolationSec = 0;
    this.talkViolationSec = 0;
    this.pulseViolationSec = 0;
    if (nextPhase === ROUND_PHASES.CHEST_LISTEN) {
      this.bearInterest = 1.0;
    }
    this._recordEvent({ type: 'phase_change', phase: nextPhase, reason: 'transition' });
  }

  step(dtSec, signal) {
    const dt = clamp(dtSec, 0, 0.25);
    if (!signal) return this.getSnapshot(null);

    if (this.phase === ROUND_PHASES.CONSENT || this.phase === ROUND_PHASES.RESULT) {
      return this.getSnapshot(signal);
    }

    if (this.phase === ROUND_PHASES.START_CHECK) {
      this._stepStartCheck(dt, signal);
      return this.getSnapshot(signal);
    }

    if (this.phase === ROUND_PHASES.TUNE_WARMUP) {
      this._stepTuneWarmup(dt, signal);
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
      this.phaseElapsed += dt;
      if (this.phaseElapsed >= this.config.victoryDepartSec) {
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

    // Active play phases: weak reading pauses judging immediately.
    if (this.isActivePlayPhase() && !signal.judgingReady) {
      if (!this.pausedWeakSignal) {
        this.weakSignalPauseCount += 1;
        this._recordEvent({
          type: 'judgement',
          outcome: 'pause_weak',
          phase: this.phase,
          reason: signal.validation?.hint || 'Signal weak — judging paused.',
          metricValue: signal.overallQuality ?? 0,
          threshold: 40,
        });
      }
      this.pausedWeakSignal = true;
      this.weakSignalHint = signal.validation?.hint || 'Reading is weak. Hold still in even light.';
      this.breathViolationSec = 0;
      this.smileViolationSec = 0;
      this.talkViolationSec = 0;
      this.pulseViolationSec = 0;

      // Safety rule: never trap a player in a hold during a weak-signal pause.
      if (this.isHoldPhase()) {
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
      return this.getSnapshot(signal);
    }

    this.pausedWeakSignal = false;
    this.weakSignalHint = '';
    this.phaseElapsed += dt;
    this.roundElapsed += dt;

    if (signal.breath?.exhaling) {
      this.lastExhaleEventTime = this.roundElapsed;
    }

    // Track pulse delta against player's own calm baseline.
    if (signal.pulse?.bpm != null && this.baseline.pulseBpm != null) {
      this.lastPulseDelta = Math.round(signal.pulse.bpm - this.baseline.pulseBpm);
      if (this.lastPulseDelta > this.peakPulseDelta) {
        this.peakPulseDelta = this.lastPulseDelta;
      }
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

  _stepStartCheck(dt, signal) {
    const val = signal.validation || {};
    this.baseline.lightOk = Boolean(val.lightOk);
    this.baseline.distanceOk = Boolean(val.distanceOk);
    this.baseline.stillnessOk = Boolean(val.stillnessOk);
    this.baseline.faceOk = Boolean(val.faceOk);
    this.baseline.totalCheckSec += dt;

    if (signal.judgingReady) {
      this.baseline.steadyElapsedSec += dt;
      if (signal.pulse?.bpm != null && signal.pulse.quality >= 40) {
        this.baseline.pulseSamples.push(signal.pulse.bpm);
        if (this.baseline.pulseSamples.length > 180) this.baseline.pulseSamples.shift();
        this.baseline.pulseBpm = median(this.baseline.pulseSamples);
      }
      if (signal.breath?.rateBpm != null && signal.breath.rateBpm > 0 && signal.breath.quality >= 40) {
        this.baseline.breathRateSamples.push(signal.breath.rateBpm);
        if (this.baseline.breathRateSamples.length > 180) this.baseline.breathRateSamples.shift();
        this.baseline.breathRateBpm = median(this.baseline.breathRateSamples);
      }
      if (Number.isFinite(signal.breath?.activity) && signal.breath.quality >= 40) {
        this.baseline.breathActivitySamples.push(signal.breath.activity);
        if (this.baseline.breathActivitySamples.length > 240) {
          this.baseline.breathActivitySamples.shift();
        }
        const calmAct = median(this.baseline.breathActivitySamples);
        this.baseline.calmBreathActivity = calmAct !== null ? Math.round(calmAct * 1000) / 1000 : null;
        if (this.baseline.breathActivitySamples.length >= 12 && calmAct !== null) {
          this.baseline.breathThreshold = computeBreathThresholdFromCalm(calmAct);
          this.baseline.thresholdSource = 'start_check';
        }
      }
    } else {
      this.baseline.steadyElapsedSec = Math.max(0, this.baseline.steadyElapsedSec - dt * 0.6);
    }

    const steadyDone = this.baseline.steadyElapsedSec >= this.config.startCheckMinSteadySec;
    const hasPulse = this.baseline.pulseBpm !== null;
    const waitedEnoughForPulse = this.baseline.totalCheckSec >= this.config.startCheckPulseWaitCapSec;

    this.baseline.ready = Boolean(
      signal.judgingReady && steadyDone && (hasPulse || waitedEnoughForPulse),
    );
  }

  _stepTuneWarmup(dt, signal) {
    if (this.warmup.done) return;

    if (!signal.judgingReady) {
      if (!this.pausedWeakSignal) {
        this.weakSignalPauseCount += 1;
        this._recordEvent({
          type: 'judgement',
          outcome: 'pause_weak',
          phase: this.phase,
          reason: signal.validation?.hint || 'Signal weak — warm-up paused.',
          metricValue: signal.overallQuality ?? 0,
          threshold: 40,
        });
      }
      this.pausedWeakSignal = true;
      this.weakSignalHint = signal.validation?.hint || 'Signal weak. Hold still in even light.';
      return;
    }

    this.pausedWeakSignal = false;
    this.weakSignalHint = '';

    const step = TUNE_WARMUP_STEPS[this.warmup.stepIndex];
    if (!step) {
      this.warmup.done = true;
      return;
    }

    this.warmup.stepElapsedSec += dt;
    this.warmup.totalElapsedSec += dt;
    this.phaseElapsed = this.warmup.stepElapsedSec;

    // Skip the first 1.0 s of each breathe/hold step when sampling so transition lag does not skew medians.
    const settledInStep = this.warmup.stepElapsedSec >= 1.0;
    if (step.kind === 'breathe' && settledInStep && Number.isFinite(signal.breath?.activity)) {
      this.warmup.breatheSamples.push(signal.breath.activity);
    } else if (step.kind === 'hold' && settledInStep && Number.isFinite(signal.breath?.activity)) {
      this.warmup.holdSamples.push(signal.breath.activity);
    } else if (step.kind === 'smile' && Number.isFinite(signal.face?.smile?.score)) {
      if (signal.face.smile.score > this.warmup.smilePeak) {
        this.warmup.smilePeak = Math.round(signal.face.smile.score * 1000) / 1000;
      }
    } else if (step.kind === 'talk' && signal.face?.talk?.detected) {
      this.warmup.talkDetectedCount += 1;
    }

    // Also refine calm pulse baseline during calm breathing segments.
    if (step.kind === 'breathe' && signal.pulse?.bpm != null && signal.pulse.quality >= 40) {
      this.baseline.pulseSamples.push(signal.pulse.bpm);
      if (this.baseline.pulseSamples.length > 240) this.baseline.pulseSamples.shift();
      this.baseline.pulseBpm = median(this.baseline.pulseSamples);
    }

    if (this.warmup.stepElapsedSec >= step.durationSec) {
      this.warmup.stepIndex += 1;
      this.warmup.stepElapsedSec = 0;

      if (this.warmup.stepIndex >= TUNE_WARMUP_STEPS.length) {
        this.warmup.done = true;
        this.warmup.active = false;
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
        this.baseline.ready = true;
        this._recordEvent({
          type: 'warmup_complete',
          phase: this.phase,
          reason: `Calibrated breath threshold=${calThreshold} from breathe=${this.warmup.breatheMedian}, hold=${this.warmup.holdMedian}.`,
          metricValue: this.warmup.breatheMedian,
          threshold: calThreshold,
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

  _stepHoldSniff(dt, signal, plannedDurationSec, nextPhase) {
    const safeCap = Math.min(plannedDurationSec, MAX_HOLD_SECONDS);
    this.currentHoldWindowSec = Math.min(this.currentHoldWindowSec + dt, MAX_HOLD_SECONDS);
    if (this.currentHoldWindowSec > this.maxObservedHoldSec) {
      this.maxObservedHoldSec = this.currentHoldWindowSec;
    }

    // Hard safety cap: never ask for > 8.0 s hold.
    if (this.currentHoldWindowSec >= MAX_HOLD_SECONDS || this.phaseElapsed >= safeCap) {
      this._enterPhase(nextPhase);
      return;
    }

    const threshold = this.getActiveBreathThreshold();
    const activity = signal.breath?.activity ?? 0;
    const breathing = Boolean(signal.breath?.exhaling) || activity >= threshold;

    if (breathing) {
      this.breathViolationSec += dt;
      if (this.breathViolationSec >= this.config.breathFailSustainSec) {
        this._triggerFail('breathed on the bear.', {
          metricValue: Math.round(activity * 1000) / 1000,
          threshold,
        });
        return;
      }
    } else {
      this.breathViolationSec = Math.max(0, this.breathViolationSec - dt * 1.5);
    }

    this._checkFaceGiveaways(dt, signal);
  }

  _stepChestListen(dt, signal) {
    let drainRate = 1.0 / this.config.chestListenBaseSec;

    const pulseReady =
      signal.pulse?.bpm != null &&
      this.baseline.pulseBpm != null &&
      (signal.pulse.stable || signal.pulse.quality >= 40);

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
    } else {
      drainRate *= 0.9;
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
      if (this.talkViolationSec >= this.config.faceFailSustainSec) {
        this._triggerFail('talked to the bear.', {
          metricValue: 1,
          threshold: 1,
        });
        return true;
      }
    } else {
      this.talkViolationSec = Math.max(0, this.talkViolationSec - dt * 1.5);
    }

    return false;
  }

  getAskedFor() {
    if (this.pausedWeakSignal) return 'paused_weak_signal';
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

    switch (this.phase) {
      case ROUND_PHASES.APPROACH:
        return {
          tone: 'calm',
          headline: 'A BEAR IS COMING — BREATHE NORMALLY',
          subline: 'Lie still in the snow. Wait for the sniff.',
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.SNIFF_1_WARN:
      case ROUND_PHASES.SNIFF_2_WARN:
        return {
          tone: 'alert',
          headline: 'NOSE COMING CLOSE — HOLD BREATH NOW',
          subline: 'Short hold (under 8 s). Do not exhale.',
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
          subline: 'The bear stepped back. Take calm breaths.',
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.BREATHE_PAUSE_2:
        return {
          tone: 'breathe',
          headline: 'BREATHE NOW',
          subline: 'Take calm breaths before one last sniff.',
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.CHEST_LISTEN_WARN:
        return {
          tone: 'pulse',
          headline: 'EAR ON YOUR CHEST — STAY CALM',
          subline: 'You may breathe softly. Pulse uses a 12 s average.',
          holdRemainingSec: null,
          holdMaxSec: null,
        };
      case ROUND_PHASES.CHEST_LISTEN:
        return {
          tone: 'pulse',
          headline: 'HEARTBEAT CHECK — STAY CALM',
          subline: 'Slower than your calm pulse makes the bear lose interest faster (12 s avg).',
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
      weakSignalPauseCount: this.weakSignalPauseCount,
      baseline: {
        ready: this.baseline.ready,
        steadyProgress: clamp(this.baseline.steadyElapsedSec / this.config.startCheckMinSteadySec, 0, 1),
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
        stillnessOk: this.baseline.stillnessOk,
        faceOk: this.baseline.faceOk,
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
        calibratedThreshold: this.warmup.calibratedThreshold,
      },
      bearInterest: this.bearInterest,
      breathDanger: clamp(this.breathViolationSec / this.config.breathFailSustainSec, 0, 1),
      pulseDanger: clamp(this.pulseViolationSec / this.config.pulseFailSustainSec, 0, 1),
      currentHoldWindowSec: this.currentHoldWindowSec,
      maxObservedHoldSec: this.maxObservedHoldSec,
      holdsSurvived: this.holdsSurvived,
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
