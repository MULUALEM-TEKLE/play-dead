/**
 * Play Dead — Renderer entry point.
 *
 * Connects the unified SignalFrame stream (either real SmartSpectra SDK via
 * main-process IPC or local SimulatedSignalSource) to BearRoundEngine,
 * BearRoundScene or TheatreStage (Three.js), SoundEngine, optional tune-mode JSONL logging,
 * and the storybook paper UI.
 */

import { BearRoundEngine, isPulseReadingValid, ROUND_PHASES, TUNE_WARMUP_STEPS } from '../game/bear-round.mjs';
import { AttackDirector } from '../game/attack.mjs';
import { AttackOverlay } from './attack-overlay.mjs';
import { Mirror } from './mirror.mjs';
import { SimulatedSignalSource } from '../signal/simulated-source.mjs';
import { MAX_TICKS, SESSION_HZ, SessionRecorder, SessionReplay } from '../signal/session.mjs';
import { createEmptySignalFrame } from '../signal/signal-types.mjs';
import { TheatreStage } from '../scene/theatre-stage.mjs';
import { BearCloseScene } from '../scene/bear-close-scene.mjs';
import { BearRoundScene, REAL_BEAR_TIMING } from '../scene/bear-round-scene.mjs';
import { ValleyScene } from '../scene/valley-scene.mjs';
import { SoundEngine, loadSoundBank } from '../audio/sound-engine.mjs';
import { HOWTO_URL } from '../howto.cjs';

const $ = (id) => document.getElementById(id);

const els = {
  canvas: $('stage-canvas'),
  bearFallbackBanner: $('bear-fallback-banner'),
  vignette: $('heartbeat-vignette'),
  topHud: $('top-hud'),
  bottomHud: $('bottom-hud'),
  modeBadge: $('mode-badge'),
  tuneBadge: $('tune-badge'),
  btnStopCamera: $('btn-stop-camera'),
  promptBanner: $('prompt-banner'),
  promptHeadline: $('prompt-headline'),
  promptSubline: $('prompt-subline'),
  holdBarWrap: $('hold-bar-wrap'),
  holdBarFill: $('hold-bar-fill'),
  interestBarWrap: $('interest-bar-wrap'),
  interestBarFill: $('interest-bar-fill'),
  timerPill: $('timer-pill'),
  btnMute: $('btn-mute'),
  volume: $('volume'),
  btnRetryHud: $('btn-retry-hud'),
  simLegend: $('sim-legend'),
  practiceLegend: $('practice-legend'),
  vitalBreath: $('vital-breath'),
  vitalPulse: $('vital-pulse'),
  vitalQuality: $('vital-quality'),

  // Error modal
  sdkErrorModal: $('sdk-error-modal'),
  sdkErrorText: $('sdk-error-text'),
  btnErrorSimulated: $('btn-error-simulated'),
  btnErrorConsent: $('btn-error-consent'),

  // Consent screen
  screenConsent: $('screen-consent'),
  tuneConsentNotice: $('tune-consent-notice'),
  keyStatusRow: $('key-status-row'),
  consentError: $('consent-error'),
  consentErrorMsg: $('consent-error-msg'),
  btnStartCamera: $('btn-start-camera'),
  btnStartSimulated: $('btn-start-simulated'),

  // Start Check screen
  screenStartCheck: $('screen-start-check'),
  checkModePill: $('check-mode-pill'),
  svgHeadGroup: $('svg-head-group'),
  svgChestGroup: $('svg-chest-group'),
  chkLight: $('chk-light'),
  chkDistance: $('chk-distance'),
  chkStillness: $('chk-stillness'),
  chkBaseline: $('chk-baseline'),
  chkBaselineDesc: $('chk-baseline-desc'),
  checkHintBar: $('check-hint-bar'),
  baselinePulseVal: $('baseline-pulse-val'),
  baselineBreathVal: $('baseline-breath-val'),
  baselineQualityVal: $('baseline-quality-val'),
  breathOnlyOffer: $('breath-only-offer'),
  btnPlayBreathOnly: $('btn-play-breath-only'),
  btnBeginRound: $('btn-begin-round'),
  btnBackConsent: $('btn-back-consent'),

  // Tune Warm-Up screen
  screenTuneWarmup: $('screen-tune-warmup'),
  warmupTitle: $('title-tune-warmup'),
  warmupInstruction: $('warmup-instruction'),
  warmupCountdown: $('warmup-countdown'),
  warmupStepsRow: $('warmup-steps-row'),
  warmupProgressFill: $('warmup-progress-fill'),
  warmupWeakBanner: $('warmup-weak-banner'),
  warmupChestTip: $('warmup-chest-tip'),
  warmupActivityVal: $('warmup-activity-val'),
  warmupPulseVal: $('warmup-pulse-val'),
  warmupTraceVal: $('warmup-trace-val'),
  warmupThreshVal: $('warmup-thresh-val'),
  warmupDoneSummary: $('warmup-done-summary'),
  warmupLogPath: $('warmup-log-path'),
  btnWarmupStartBear: $('btn-warmup-start-bear'),
  btnWarmupBack: $('btn-warmup-back'),
  warmupPracticeRow: $('warmup-practice-row'),
  btnWarmupP1: $('btn-warmup-p1'),
  btnWarmupP2: $('btn-warmup-p2'),
  btnWarmupP3: $('btn-warmup-p3'),

  // Result Card
  screenResult: $('screen-result'),
  resultKicker: $('result-kicker'),
  resultTitle: $('result-title'),
  resultCause: $('result-cause'),
  resBaselinePulse: $('res-baseline-pulse'),
  resHolds: $('res-holds'),
  resMaxHold: $('res-max-hold'),
  resultTunePath: $('result-tune-path'),
  btnInstantRetry: $('btn-instant-retry'),
  btnRecheck: $('btn-recheck'),
  btnResultConsent: $('btn-result-consent'),
  btnResultP1: $('btn-result-p1'),
  btnResultP2: $('btn-result-p2'),
  btnResultP3: $('btn-result-p3'),
};

const api = window.playDeadApi || null;
let stage = null;
let bearCloseScene = null;
let bearCloseStepped = false;
let valleyScene = null;
let valleyStepped = false;
let activeBearKind = 'felt';
let fallbackLine = '';
const engine = new BearRoundEngine();
const simSource = new SimulatedSignalSource();
const sound = new SoundEngine({ muted: false, volume: Number(localStorage.getItem('pd-volume') ?? 0.8) });
// Decode the clips at once, and start sound on the very first press anywhere.
loadSoundBank().catch(err => console.warn('[sound] bank', err));
for (const type of ['pointerdown', 'keydown']) window.addEventListener(type, () => sound.unlockFromGesture(), true);
const attack = new AttackDirector();
const attackOverlay = new AttackOverlay($('attack-canvas'), els.canvas, $('attack-heart'));
const mirror = new Mirror([$('mirror-canvas'), $('corner-mirror-canvas')]);
let showMeInCheck = true, showMeInPlay = false, mirrorWanted = false;
api?.onMirrorFrame?.(frame => { if (mirrorWanted) mirror.frame(frame); });
$('toggle-show-me').addEventListener('change', e => { showMeInCheck = e.target.checked; });
function toggleShowMeInPlay() {
  showMeInPlay = !showMeInPlay;
  $('btn-show-me').setAttribute('aria-pressed', String(showMeInPlay));
}
$('btn-show-me').addEventListener('click', toggleShowMeInPlay);

// Start Check: mirror on by default. Play: off by default, a small corner
// mirror when on, and always while the game pauses for "move back".
function syncMirror(snap, isCheck, isPlay) {
  if (activeSourceKind === 'replay') {
    $('mirror-canvas').classList.add('hidden');
    $('toggle-show-me').parentElement.classList.add('hidden');
    $('corner-mirror').classList.add('hidden');
    return;
  }
  const moveBack = isPlay && snap.pausedWeakSignal && /move back/i.test(snap.weakSignalHint || '');
  const corner = isPlay && (showMeInPlay || moveBack);
  const inCheck = isCheck && showMeInCheck;
  $('mirror-canvas').classList.toggle('hidden', !inCheck);
  $('corner-mirror').classList.toggle('hidden', !corner);
  if (corner) {
    setCheckClass($('corner-outline'), !moveBack);
    setTextIfChanged($('corner-mirror-line'), moveBack ? 'Move back a little' : '');
  }
  const want = (inCheck || corner) && Boolean(snap.signal?.cameraActive);
  if (want !== mirrorWanted) {
    mirrorWanted = want;
    api?.setMirror?.(want);
    if (!want) mirror.stop();
  }
  if (inCheck || corner) mirror.placeholder(roundStepped ? simSource.elapsedSec : performance.now() / 1000);
}

let activeSourceKind = 'simulated'; // 'sdk' | 'simulated' | 'replay'
let recording = null, replay = null;
let recordingTicks = 0, saveStatus = '';

function beginCameraCheck() {
  engine.beginStartCheck();
  saveStatus = '';
  if (bootConfig.recordSession && activeSourceKind === 'sdk' && stage.visit) {
    recording = new SessionRecorder();
    recordingTicks = 0;
  }
}

async function finishRecording() {
  const current = recording;
  recording = null;
  saveStatus = 'Saving private signals…';
  const saved = await api.saveSession(current.data).catch(() => false);
  if (!recording && engine.phase === ROUND_PHASES.RESULT) {
    saveStatus = saved ? 'Private signals saved in _/private/. Recheck to record again.'
      : 'Recording could not be saved. Check disk space and permissions.';
  }
}
let latestSdkFrame = createEmptySignalFrame('sdk', Date.now());
let lastSnapshot = engine.getSnapshot(latestSdkFrame);
let bootConfig = {
  hasApiKey: false,
  sdkVersion: 'unknown',
  telemetryEnabled: false,
  forceSimulated: false,
  muted: false,
  tuneMode: false,
  sceneMode: 'bear-round',
  hasOwnBear: false,
  captureSize: null,
};

// Tune logging state (strictly inactive when bootConfig.tuneMode === false)
let tuneRunActive = false;
let tuneRunStartedMs = 0;
let tuneFilePath = null;
let tuneSampleAccumSec = 0;

// Frame timing telemetry (for 60 fps verification)
const perfStats = {
  frameCount: 0,
  frameDeltasMs: [],
  avgFps: 0,
  p99FrameMs: 0,
  worstFrameMs: 0,
};

function resetPerfStats() {
  perfStats.frameCount = 0;
  perfStats.frameDeltasMs.length = 0;
  perfStats.avgFps = 0;
  perfStats.p99FrameMs = 0;
  perfStats.worstFrameMs = 0;
}

function recordFrameTiming(dtMs) {
  if (dtMs <= 0) return;
  const highResScene = Boolean(bearCloseScene || valleyScene);
  perfStats.frameCount += 1;
  perfStats.frameDeltasMs.push(dtMs);
  // Hold the entire 8.2 s measurement window, including slow frames.
  if (perfStats.frameDeltasMs.length > (highResScene ? 1500 : 300)) {
    perfStats.frameDeltasMs.shift();
  }
  if (dtMs > perfStats.worstFrameMs) {
    perfStats.worstFrameMs = Math.round(dtMs * 100) / 100;
  }
  if (perfStats.frameCount % (highResScene ? 60 : 10) === 0 && perfStats.frameDeltasMs.length > 5) {
    const arr = perfStats.frameDeltasMs;
    const sum = arr.reduce((a, b) => a + b, 0);
    const meanMs = sum / arr.length;
    const sorted = [...arr].sort((a, b) => a - b);
    const p99 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
    perfStats.avgFps = Math.round((1000 / meanMs) * 10) / 10;
    perfStats.p99FrameMs = Math.round(p99 * 10) / 10;
  }
}

function showConsentError(msg) {
  els.keyStatusRow.classList.toggle('hidden', Boolean(msg));
  if (!msg) {
    els.consentError.classList.add('hidden');
    els.consentErrorMsg.textContent = '';
    return;
  }
  els.consentErrorMsg.textContent = msg;
  els.consentError.classList.remove('hidden');
}

function showGlobalSdkError(msg) {
  els.sdkErrorText.textContent = msg;
  els.sdkErrorModal.classList.remove('hidden');
}

function hideGlobalSdkError() {
  els.sdkErrorModal.classList.add('hidden');
  els.sdkErrorText.textContent = '';
}

function updateMuteUi() {
  els.btnMute.textContent = sound.muted ? 'Sound: Off' : 'Sound: On';
  els.btnMute.setAttribute('aria-pressed', String(sound.muted));
}

function updateModeBadges(cameraActive) {
  const isSim = activeSourceKind === 'simulated';
  const badgeText = replay ? 'RECORDED SIGNALS • CAMERA OFF' : isSim ? 'SIMULATED'
    : cameraActive ? 'LIVE CAMERA • ON' : 'LIVE CAMERA • STARTING';
  for (const el of [els.modeBadge, els.checkModePill]) {
    const style = `pill ${isSim ? 'pill-sim' : 'pill-live'}`;
    setTextIfChanged(el, badgeText);
    if (el.className !== style) el.className = style;
  }

  els.tuneBadge.classList.toggle('hidden', !bootConfig.tuneMode && !recording);
  els.btnStopCamera.classList.toggle('hidden', isSim || Boolean(replay));
  els.simLegend.classList.toggle('hidden', !isSim);
}

async function beginTuneFileIfEnabled(sourceKind) {
  if (!bootConfig.tuneMode || !api) return;
  const res = await api.startTuneRun(sourceKind);
  if (res && res.active) {
    tuneRunActive = true;
    tuneRunStartedMs = Date.now();
    tuneFilePath = res.filePath;
    tuneSampleAccumSec = 0;
  }
}

async function endTuneFileIfActive() {
  if (!tuneRunActive || !api) return;
  tuneRunActive = false;
  await api.endTuneRun().catch(() => {});
}

function buildTunePayload(snap, eventType, judgementObj = null, override = null) {
  const sig = snap.signal;
  const breathReady = sig?.breathJudgingReady ?? Boolean(sig?.judgingReady);
  const faceReady = sig?.faceJudgingReady ?? Boolean(sig?.judgingReady);
  const pulseReady = sig?.pulseJudgingReady ?? Boolean(sig?.pulse?.bpm != null && sig?.pulse?.stable);
  const breathState = !breathReady
    ? 'weak'
    : sig.breath.holding
      ? 'holding'
      : sig.breath.exhaling
        ? 'exhaling'
        : 'breathing';

  return {
    tMs: Date.now() - tuneRunStartedMs,
    event: eventType,
    source: activeSourceKind,
    phase: override?.phase ?? snap.phase,
    warmupStep: override?.warmupStep !== undefined ? override.warmupStep : (snap.warmup?.step?.id ?? null),
    askedFor: override?.askedFor ?? snap.askedFor,
    breath: {
      state: breathState,
      rawTrace: sig?.breath?.traceValue ?? null,
      rateBpm: sig?.breath?.rateBpm ?? null,
      rateConfidence: sig?.breath?.rateConfidence ?? 0,
      activity: sig?.breath?.activity ?? 0,
      exhaling: Boolean(sig?.breath?.exhaling),
      holding: Boolean(sig?.breath?.holding),
      threshold: snap.baseline.breathThreshold,
      quality: sig?.breath?.quality ?? 0,
      stable: Boolean(sig?.breath?.stable),
    },
    pulse: {
      bpm: sig?.pulse?.bpm ?? null,
      rawValue: sig?.pulse?.rawValue ?? null,
      rawConfidence: sig?.pulse?.rawConfidence ?? 0,
      rawStable: Boolean(sig?.pulse?.rawStable),
      traceValue: sig?.pulse?.traceValue ?? null,
      baselineBpm: snap.baseline.pulseBpm,
      deltaBpm: snap.lastPulseDelta,
      quality: sig?.pulse?.quality ?? 0,
      stable: Boolean(sig?.pulse?.stable),
    },
    quality: {
      overall: sig?.overallQuality ?? 0,
      judgingReady: Boolean(sig?.judgingReady),
      breathReady: Boolean(breathReady),
      faceReady: Boolean(faceReady),
      pulseReady: Boolean(pulseReady),
      validationCode: sig?.validation?.code ?? 'UNKNOWN',
    },
    face: {
      blink: Boolean(sig?.face?.blink?.detected),
      blinkQuality: sig?.face?.blink?.quality ?? 0,
      smile: Boolean(sig?.face?.smile?.detected),
      smileScore: sig?.face?.smile?.score ?? 0,
      smileQuality: sig?.face?.smile?.quality ?? 0,
      talk: Boolean(sig?.face?.talk?.detected),
      talkQuality: sig?.face?.talk?.quality ?? 0,
      stillness: sig?.face?.stillness?.score ?? 1,
    },
    diagnostics: sig?.diagnostics || null,
    judgement: judgementObj,
  };
}

function flushTuneLogs(dtSec, snap) {
  if (!bootConfig.tuneMode || !tuneRunActive || !api) return;
  if (snap.phase === ROUND_PHASES.CONSENT) return;

  // Always log every discrete phase change & judgement event immediately.
  const events = engine.drainEvents();
  for (const ev of events) {
    const isJudgement = ev.type === 'judgement' || ev.type === 'warmup_complete';
    api.writeTuneRecord(
      buildTunePayload(
        snap,
        ev.type,
        isJudgement
          ? {
              outcome: ev.outcome || 'calibrated',
              reason: ev.reason || '',
              metricValue: ev.metricValue ?? null,
              threshold: ev.threshold ?? null,
            }
          : null,
        {
          phase: ev.phase,
          askedFor: ev.askedFor,
          warmupStep: ev.warmupStep,
        },
      ),
    );
  }

  // Write continuous numeric samples at 10 Hz during check, warm-up, and active play.
  if (snap.phase !== ROUND_PHASES.RESULT) {
    tuneSampleAccumSec += dtSec;
    if (tuneSampleAccumSec >= 0.1) {
      tuneSampleAccumSec %= 0.1;
      api.writeTuneRecord(buildTunePayload(snap, 'sample', null));
    }
  }
}

let cameraAttempt = 0;

const liveConsent = $('live-consent');
function resetLiveConsent() {
  liveConsent.checked = false;
  liveConsent.disabled = false;
  els.btnStartCamera.disabled = true;
  els.btnStartCamera.textContent = 'Consent & Start with Camera';
}
liveConsent.addEventListener('change', () => {
  els.btnStartCamera.disabled = !liveConsent.checked || !bootConfig.hasApiKey || bootConfig.forceSimulated;
});

async function stopCameraAndReturnToConsent() {
  recording = null;
  cameraAttempt++;
  hideGlobalSdkError();
  simSource.stop();
  await endTuneFileIfActive();
  if (api && activeSourceKind === 'sdk') {
    await api.stopLiveCamera().catch(() => {});
  }
  activeSourceKind = 'simulated';
  latestSdkFrame = createEmptySignalFrame('sdk', Date.now());
  engine.returnToConsent();
  resetLiveConsent();
  syncScreens(engine.getSnapshot(latestSdkFrame));
}

async function startWithCamera() {
  if (!liveConsent.checked || !bootConfig.hasApiKey || bootConfig.forceSimulated) return;
  const attempt = ++cameraAttempt;
  sound.unlockFromGesture();
  showConsentError('');
  hideGlobalSdkError();
  if (!api) {
    showConsentError('Electron bridge is not available. Switch to Simulated mode.');
    return;
  }
  liveConsent.disabled = true;
  // Keep a pending system permission request from racing a switch to the keyboard.
  els.btnStartSimulated.disabled = true;
  els.btnStartCamera.disabled = true;
  els.btnStartCamera.textContent = 'Starting Camera...';
  const res = await api.startLiveCamera().catch(() => ({
    ok: false, error: 'The camera service did not respond. Try again or play in simulated mode.',
  }));
  els.btnStartSimulated.disabled = false;
  if (attempt !== cameraAttempt) return;
  if (!res || !res.ok) {
    resetLiveConsent();
    showConsentError(
      res?.error || 'Could not start live camera. Check camera permission or switch to Simulated mode.',
    );
    return;
  }
  activeSourceKind = 'sdk';
  latestSdkFrame = createEmptySignalFrame('sdk', Date.now());
  await beginTuneFileIfEnabled('sdk');
  if (attempt !== cameraAttempt) return;
  beginCameraCheck();
  updateModeBadges(true);
}

async function startSimulated() {
  recording = null;
  saveStatus = '';
  cameraAttempt++;
  resetLiveConsent();
  sound.unlockFromGesture();
  showConsentError('');
  hideGlobalSdkError();
  if (api) {
    await api.stopLiveCamera().catch(() => {});
  }
  activeSourceKind = 'simulated';
  simSource.reset();
  simSource.start();
  await beginTuneFileIfEnabled('simulated');
  engine.beginStartCheck();
  updateModeBadges(false);
}

function advanceFromStartCheck() {
  sound.unlockFromGesture();
  if (engine.phase !== ROUND_PHASES.START_CHECK || !engine.baseline.ready) return;
  if (bootConfig.tuneMode) {
    engine.beginTuneWarmup();
  } else {
    recording?.startRound(engine.baseline.breathOnlyMode);
    engine.startRound();
  }
}

function chooseBreathOnlyFallback() {
  sound.unlockFromGesture();
  if (engine.phase !== ROUND_PHASES.START_CHECK) return;
  if (!engine.baseline.pulseTimedOut && !engine.baseline.breathOnlyMode) return;
  engine.enableBreathOnlyMode();
  advanceFromStartCheck();
}

function advanceFromTuneWarmup() {
  sound.unlockFromGesture();
  if (engine.phase !== ROUND_PHASES.TUNE_WARMUP || !engine.warmup.done) return;
  engine.startRound();
}

function canUsePracticeShortcuts() {
  if (engine.phase === ROUND_PHASES.CONSENT) return false;
  if (engine.phase === ROUND_PHASES.START_CHECK) return Boolean(engine.baseline.ready);
  if (engine.phase === ROUND_PHASES.TUNE_WARMUP) return Boolean(engine.warmup.done);
  return true;
}

function jumpToPractice(partNumber) {
  if (!canUsePracticeShortcuts()) return false;
  recording = null;
  saveStatus = '';
  sound.unlockFromGesture();
  return engine.jumpToPracticePart(partNumber);
}

function retryBearRound() {
  recording = null;
  saveStatus = '';
  sound.unlockFromGesture();
  engine.retryRound();
  attack.reset();
  attackOverlay.clear();
}

function setTextIfChanged(el, text) {
  if (el && el.textContent !== text) {
    el.textContent = text;
  }
}

function setCheckClass(el, state) {
  el.classList.toggle('ok', state === true);
  el.classList.toggle('bad', state === false);
}

// Let the bear deliver the joke with a look before the next instruction.
// Never cover a weak-signal hint, breath timer or absent pulse reading.
function roundPrompt(snap) {
  const p = snap.prompt;
  if (activeBearKind !== 'own-brown-round' || snap.pausedWeakSignal || snap.chestHint) return p;
  const t = snap.phaseElapsed;
  switch (snap.phase) {
    case ROUND_PHASES.APPROACH:
      return { ...p, headline: 'Breathe normally', subline:
        t < 5 ? 'Lie still in the snow.' :
        t < 12 ? 'You are a perfectly ordinary snowdrift.' :
        t < 19.9 ? 'Snowdrifts don’t smile.' : 'The bear is about to sniff you.' };
    case ROUND_PHASES.BREATHE_PAUSE_1:
      return { ...p, headline: 'Breathe now', subline: 'Take a few easy breaths.' };
    case ROUND_PHASES.BREATHE_PAUSE_2:
      return { ...p, headline: 'Breathe now', subline: t < 3.2 ? 'Looks like you fooled it.' : 'Oh. One more sniff.' };
    case ROUND_PHASES.SNIFF_2:
      if (t > 3.1) return { ...p, subline: `Don’t smile. Just ${p.holdRemainingSec.toFixed(1)} s left.` };
      break;
    case ROUND_PHASES.FAIL_OFFENDED:
      if (t > 2.8) return { ...p, headline: 'Caught alive', subline: 'The bear took that personally.' };
      break;
    case ROUND_PHASES.VICTORY_DEPART:
      if (t > 2.3) return { ...p, headline: 'Breathe freely', subline: 'Excellent work, snowdrift.' };
      break;
  }
  return p;
}

function syncScreens(snap) {
  const phase = snap.phase;
  const isConsent = phase === ROUND_PHASES.CONSENT;
  const isCheck = phase === ROUND_PHASES.START_CHECK;
  const isWarmup = phase === ROUND_PHASES.TUNE_WARMUP;
  const isResult = phase === ROUND_PHASES.RESULT;
  const enteringResult = isResult && els.screenResult.classList.contains('hidden');
  const isPlay = !isConsent && !isCheck && !isWarmup && !isResult;
  document.body.classList.toggle('playing', isPlay);

  els.screenConsent.classList.toggle('hidden', !isConsent);
  els.screenStartCheck.classList.toggle('hidden', !isCheck);
  els.screenTuneWarmup.classList.toggle('hidden', !isWarmup);
  els.screenResult.classList.toggle('hidden', !isResult);
  if (enteringResult) els.screenResult.classList.toggle('card-in', attack.active);

  els.topHud.classList.toggle('hidden', isConsent);
  els.bottomHud.classList.toggle('hidden', isConsent);
  els.promptBanner.classList.toggle('hidden', !isPlay);
  els.btnRetryHud.classList.toggle('hidden', !isPlay);
  els.practiceLegend.classList.toggle('hidden', !isPlay || !bootConfig.tuneMode || snap.visiting);

  updateModeBadges(Boolean(snap.signal?.cameraActive));

  if (isCheck) {
    const simulated = activeSourceKind === 'simulated';
    setTextIfChanged($('title-start-check'), replay ? 'Recorded Start Check' : simulated ? 'Keyboard practice' : 'Get comfy in front of the camera');
    setTextIfChanged($('source-note'), replay ? 'Recorded signals · No camera images were saved.' : !simulated
      ? 'Live camera · Images stay on this device. Presage shares measurements with Anthropic for AI Insights.'
      : 'Simulated signals · This is a drawing. The camera is off.');
    const b = snap.baseline;
    const sig = snap.signal;
    const framed = b.distanceOk && b.chestOk;
    const pulseOk = b.pulseBpm !== null || b.breathOnlyMode;
    setCheckClass(els.chkLight, b.lightOk);
    setCheckClass(els.chkDistance, framed);
    setCheckClass(els.chkStillness, b.stillnessOk);
    setCheckClass(els.chkBaseline, pulseOk ? true : b.pulseTimedOut ? false : null);
    els.chkBaseline.classList.toggle('wait', !pulseOk && !b.pulseTimedOut);
    setTextIfChanged(els.chkBaselineDesc, b.pulseTimedOut ? 'No pulse yet: add front light' : 'Finding your pulse... keep still');

    // The outline turns green when head and upper chest sit inside it.
    setCheckClass(els.svgHeadGroup, b.faceOk && b.distanceOk);
    setCheckClass(els.svgChestGroup, b.chestOk);

    const firstFix = simulated ? 'Setting up simulated signals…'
      : !b.lightOk ? 'Too dark: face a lamp or window'
      : !framed ? 'Move back a little'
      : !b.stillnessOk ? 'Hold still a moment'
      : 'Finding your pulse... keep still';
    const readyHint = b.pulseBpm === null ? 'Ready for breath-only play.'
      : simulated ? `Ready. Simulated pulse: ${b.pulseBpm} bpm.`
      : `Got you. Your calm heart: ${b.pulseBpm} bpm.`;
    setTextIfChanged(els.checkHintBar, b.ready ? readyHint : firstFix);

    // Numbers live behind "details".
    const shownPulse = b.livePulseBpm ?? b.pulseBpm;
    setTextIfChanged(els.baselinePulseVal, shownPulse !== null
      ? `${shownPulse} bpm${snap.reading ? ' · reading' : ''}`
      : b.pulseTimedOut ? '-- (not read)' : '-- (waiting)');
    setTextIfChanged(els.baselineBreathVal, b.breathRateBpm !== null
      ? `${b.breathRateBpm} /min`
      : sig?.breath?.stable ? 'Trace ready' : '--');
    setTextIfChanged(els.baselineQualityVal, `${b.breathThreshold.toFixed(2)} / ${sig?.overallQuality ?? 0}%`);

    els.breathOnlyOffer.classList.toggle('hidden', !b.canOfferBreathOnly);
    setTextIfChanged($('sc-ready-note'), bootConfig.tuneMode
      ? 'First, 30 calm seconds so we know your normal'
      : 'Then lie still in the snow. The bear takes its time.');
    els.btnBeginRound.disabled = !b.ready;
  }
  syncMirror(snap, isCheck, isPlay);

  if (isWarmup) {
    const w = snap.warmup;
    const sig = snap.signal;
    const step = w.step;

    if (w.done) {
      els.warmupTitle.textContent = 'Warm-Up & 30 s Pulse Check Complete';
      const pulseSummary =
        w.pulseStillMedian !== null
          ? `Pulse still median: ${w.pulseStillMedian} bpm`
          : snap.baseline.pulseBpm !== null
            ? `Baseline pulse: ${snap.baseline.pulseBpm} bpm`
            : 'Pulse: none read';
      els.warmupInstruction.textContent =
        `Breathe: ${w.breatheMedian ?? '--'} | Hold: ${w.holdMedian ?? '--'} | Smile: ${w.smilePeak.toFixed(2)} | Talk: ${w.talkDetectedCount} | ${pulseSummary}`;
      els.warmupCountdown.textContent = 'Ready';
    } else if (step) {
      els.warmupTitle.textContent = step.label;
      els.warmupInstruction.textContent = step.instruction;
      els.warmupCountdown.textContent = `${w.stepRemainingSec.toFixed(1)} s`;
    }

    const totalPct = Math.round(Math.min(1, w.totalElapsedSec / w.totalDurationSec) * 100);
    els.warmupProgressFill.style.width = `${w.done ? 100 : totalPct}%`;

    const stepNodes = els.warmupStepsRow.querySelectorAll('.wstep');
    stepNodes.forEach((node, idx) => {
      const def = TUNE_WARMUP_STEPS[idx];
      node.classList.toggle('hold', def?.kind === 'hold');
      node.classList.toggle('pulse-still', def?.kind === 'pulse_still');
      node.classList.toggle('done', w.done || idx < w.stepIndex);
      node.classList.toggle('active', !w.done && idx === w.stepIndex);
    });

    els.warmupWeakBanner.classList.toggle('hidden', !snap.pausedWeakSignal);
    if (snap.pausedWeakSignal) {
      setTextIfChanged(
        els.warmupWeakBanner,
        `Signal weak — paused. ${snap.weakSignalHint}`,
      );
    }

    const showChestTip = !snap.pausedWeakSignal && Boolean(snap.chestHint);
    els.warmupChestTip.classList.toggle('hidden', !showChestTip);
    if (showChestTip) {
      setTextIfChanged(els.warmupChestTip, snap.chestHint);
    }

    els.warmupActivityVal.textContent = (sig?.breath?.activity ?? 0).toFixed(2);
    els.warmupPulseVal.textContent =
      snap.displayPulse != null
        ? `${snap.displayPulse} bpm${snap.reading ? ' · reading' : ''}`
        : 'Reading…';
    els.warmupTraceVal.textContent =
      sig?.breath?.traceValue != null ? sig.breath.traceValue.toFixed(3) : '--';
    els.warmupThreshVal.textContent = snap.baseline.breathThreshold.toFixed(2);

    els.warmupDoneSummary.classList.toggle('hidden', !w.done);
    if (w.done) {
      const pulseNote =
        w.pulseStillMedian !== null
          ? ` 30 s pulse check median: ${w.pulseStillMedian} bpm (clean OK ${w.pulseStillCleanOkSec} s).`
          : ` No pulse read during 30 s still check (clean OK ${w.pulseStillCleanOkSec} s).`;
      els.warmupDoneSummary.textContent = `Breath cutoff set to ${snap.baseline.breathThreshold.toFixed(2)} from breathe (${w.breatheMedian ?? '--'}) and holds (${w.holdMedian ?? '--'}).${pulseNote}`;
    }
    const shortTunePath = tuneFilePath ? tuneFilePath.replace(/^.*\/_\/tune\//, '_/tune/') : '';
    els.warmupLogPath.textContent = shortTunePath ? `Saving tune data to: ${shortTunePath}` : '';
    els.btnWarmupStartBear.disabled = !w.done;
    els.warmupPracticeRow.classList.toggle('hidden', !w.done);
  }

  if (isPlay) {
    const p = phase === ROUND_PHASES.VALLEY
      ? { tone: 'calm', headline: 'Early spring.', subline: 'The bears are awake.', holdRemainingSec: null, holdMaxSec: null }
      : snap.shh ? { ...snap.prompt, tone: 'alert', headline: 'Shh!', subline: 'No talking. Bears have good ears.' }
      : roundPrompt(snap);
    const tone = `prompt-banner tone-${p.tone}`;
    if (els.promptBanner.className !== tone) els.promptBanner.className = tone;
    setTextIfChanged(els.promptHeadline, p.headline);
    setTextIfChanged(els.promptSubline, p.subline);

    if (p.holdRemainingSec !== null && p.holdMaxSec) {
      els.holdBarWrap.classList.remove('hidden');
      const pct = Math.max(0, Math.min(100, (p.holdRemainingSec / p.holdMaxSec) * 100));
      els.holdBarFill.style.width = `${pct}%`;
    } else {
      els.holdBarWrap.classList.add('hidden');
    }

    const showInterest = phase === ROUND_PHASES.CHEST_LISTEN && isPulseReadingValid(snap);
    els.interestBarWrap.classList.toggle('hidden', !showInterest);
    if (showInterest) {
      els.interestBarFill.style.width = `${Math.round(snap.bearInterest * 100)}%`;
    }
  }

  if (enteringResult) {
    const passed = snap.outcome === 'passed';
    els.resultKicker.textContent = passed ? snap.visiting ? 'Fooled them both' : 'Survived the bear' : 'Caught alive';
    els.resultTitle.textContent = `Dead for ${snap.deadDurationText}.`;
    els.resultCause.textContent = passed
      ? snap.visiting ? 'A perfectly ordinary snowdrift. They never suspected a thing.' : 'The bear bought it and wandered away.'
      : `Cause of life: ${snap.causeOfLife}`;
    els.resultCause.className = `result-cause ${passed ? 'passed' : ''}`;
    els.resBaselinePulse.textContent =
      snap.baseline.pulseBpm !== null ? `${snap.baseline.pulseBpm} bpm` : 'Unavailable';
    els.resHolds.textContent = `${snap.holdsSurvived} / 2`;
    $('last-stat').textContent = snap.visiting ? 'Stares Survived' : 'Longest Hold';
    els.resMaxHold.textContent = snap.visiting ? `${snap.staresSurvived} / 2` : `${snap.maxObservedHoldSec.toFixed(1)} s`;

    if (saveStatus) {
      els.resultTunePath.classList.remove('hidden');
      els.resultTunePath.textContent = saveStatus;
    } else if (bootConfig.tuneMode && tuneFilePath) {
      els.resultTunePath.classList.remove('hidden');
      const shortTunePath = tuneFilePath.replace(/^.*\/_\/tune\//, '_/tune/');
      els.resultTunePath.textContent = `Tune log saved: ${shortTunePath}`;
    } else {
      els.resultTunePath.classList.add('hidden');
    }
  }

  // Shared HUD readouts
  setTextIfChanged(els.timerPill, snap.deadDurationText);
  const sig = snap.signal;
  if (sig) {
    const breathReady = sig.breathJudgingReady ?? sig.judgingReady;
    setTextIfChanged(els.vitalBreath, !breathReady
      ? 'Weak'
      : sig.breath.holding
        ? 'Holding'
        : sig.breath.exhaling
          ? 'Exhaling'
          : 'Breathing');
    setTextIfChanged(els.vitalPulse,
      snap.displayPulse != null
        ? `${snap.displayPulse} bpm${snap.reading ? ' · reading' : ''}`
        : snap.baseline.breathOnlyMode
          ? 'Breath only'
          : '--');
    setTextIfChanged(els.vitalQuality, `${sig.overallQuality}%`);
  }

  // Heartbeat vignette pulse during CHEST_LISTEN
  const isChest = phase === ROUND_PHASES.CHEST_LISTEN && !snap.pausedWeakSignal;
  els.vignette.style.opacity = isChest && stage ? String(stage.heartbeatGlow * 0.75) : '0';
}

// Wire buttons
els.btnStartCamera.addEventListener('click', startWithCamera);
els.btnStartSimulated.addEventListener('click', startSimulated);
els.btnErrorSimulated.addEventListener('click', startSimulated);
els.btnErrorConsent.addEventListener('click', stopCameraAndReturnToConsent);
els.btnBeginRound.addEventListener('click', advanceFromStartCheck);
els.btnPlayBreathOnly.addEventListener('click', chooseBreathOnlyFallback);
els.btnWarmupStartBear.addEventListener('click', advanceFromTuneWarmup);
els.btnWarmupBack.addEventListener('click', stopCameraAndReturnToConsent);
els.btnWarmupP1.addEventListener('click', () => jumpToPractice(1));
els.btnWarmupP2.addEventListener('click', () => jumpToPractice(2));
els.btnWarmupP3.addEventListener('click', () => jumpToPractice(3));
els.btnBackConsent.addEventListener('click', stopCameraAndReturnToConsent);
els.btnStopCamera.addEventListener('click', stopCameraAndReturnToConsent);
els.btnInstantRetry.addEventListener('click', retryBearRound);
els.btnRetryHud.addEventListener('click', retryBearRound);
els.btnResultP1.addEventListener('click', () => jumpToPractice(1));
els.btnResultP2.addEventListener('click', () => jumpToPractice(2));
els.btnResultP3.addEventListener('click', () => jumpToPractice(3));
els.btnRecheck.addEventListener('click', beginCameraCheck);
els.btnResultConsent.addEventListener('click', stopCameraAndReturnToConsent);
els.btnMute.addEventListener('click', () => {
  sound.setMuted(!sound.muted);
  updateMuteUi();
});
els.volume.value = String(Math.round(sound.volume * 100));
els.volume.addEventListener('input', () => {
  sound.setVolume(Number(els.volume.value) / 100);
  localStorage.setItem('pd-volume', String(sound.volume));
});

// Keyboard controls (global shortcuts + simulated signal inputs)
window.addEventListener('keydown', (event) => {
  if (valleyScene) {
    if (event.code === 'Digit1') valleyScene.setView({ view: 'wide', resetClock: true });
    else if (event.code === 'Digit2') valleyScene.setView({ view: 'down', resetClock: true });
    else if (event.code === 'Digit3') valleyScene.setView({ view: 'lying', resetClock: true });
    else if (event.code === 'Digit4') valleyScene.setView({ view: 'fly', resetClock: true });
    return;
  }
  if (bearCloseScene) {
    if (event.code === 'Digit1') bearCloseScene.pose({ preset: 'front', clipTime: 1.13, resetClock: true });
    else if (event.code === 'Digit2') bearCloseScene.pose({ preset: 'three-quarter', clipTime: 2.72, resetClock: true });
    else if (event.code === 'Digit3') bearCloseScene.pose({ preset: 'muzzle-15cm', clipTime: 0.48, resetClock: true });
    else if (event.code === 'Digit4') bearCloseScene.pose({ preset: 'clip', resetClock: true });
    else if (event.code === 'KeyF') bearCloseScene.pose({ furEnabled: !bearCloseScene.poseState.furEnabled });
    return;
  }
  if (event.code === 'Escape') {
    if (engine.phase !== ROUND_PHASES.CONSENT) {
      stopCameraAndReturnToConsent();
    }
    return;
  }

  if (event.code === 'Enter') {
    if (engine.phase === ROUND_PHASES.START_CHECK && engine.baseline.ready) {
      event.preventDefault();
      advanceFromStartCheck();
      return;
    }
    if (engine.phase === ROUND_PHASES.TUNE_WARMUP && engine.warmup.done) {
      event.preventDefault();
      advanceFromTuneWarmup();
      return;
    }
    if (engine.phase === ROUND_PHASES.RESULT) {
      event.preventDefault();
      retryBearRound();
      return;
    }
  }

  if (event.code === 'KeyV' && !event.repeat) toggleShowMeInPlay();
  if (event.code === 'KeyR' && !event.repeat) {
    if (engine.phase === ROUND_PHASES.RESULT || engine.isActivePlayPhase() ||
        engine.phase === ROUND_PHASES.FAIL_OFFENDED || engine.phase === ROUND_PHASES.VICTORY_DEPART) {
      event.preventDefault();
      retryBearRound();
      return;
    }
  }

  // Direct keyboard practice shortcuts: 1 first sniff, 2 heartbeat check, 3 second sniff.
  if (!event.repeat && canUsePracticeShortcuts()) {
    if (event.code === 'Digit1' || event.code === 'Numpad1') {
      event.preventDefault();
      jumpToPractice(1);
      return;
    }
    if (event.code === 'Digit2' || event.code === 'Numpad2') {
      event.preventDefault();
      jumpToPractice(2);
      return;
    }
    if (event.code === 'Digit3' || event.code === 'Numpad3') {
      event.preventDefault();
      jumpToPractice(3);
      return;
    }
  }

  if (activeSourceKind === 'simulated' && engine.phase !== ROUND_PHASES.CONSENT) {
    if (simSource.setKeyState(event.code, true)) {
      event.preventDefault();
    }
  }
});

window.addEventListener('keyup', (event) => {
  if (activeSourceKind === 'simulated') {
    if (simSource.setKeyState(event.code, false)) {
      event.preventDefault();
    }
  }
});

window.addEventListener('resize', () => {
  if (valleyScene) {
    if (!bootConfig.captureSize) {
      valleyScene.resize(window.innerWidth, window.innerHeight);
    }
    return;
  }
  if (bearCloseScene) {
    if (!bootConfig.captureSize) {
      bearCloseScene.resize(window.innerWidth, window.innerHeight);
    }
    return;
  }
  if (stage) {
    stage.resize(window.innerWidth, window.innerHeight);
  }
});

// Subscribe to main-process SmartSpectra IPC events
if (api) {
  api.onSignalFrame((frame) => {
    latestSdkFrame = frame;
  });
  api.onSdkError(async (err) => {
    recording = null;
    const msg =
      err?.message ||
      'The camera or SmartSpectra SDK stopped unexpectedly. Switch to Simulated mode or try again.';
    if (engine.phase === ROUND_PHASES.CONSENT || engine.phase === ROUND_PHASES.START_CHECK) {
      // Model downloads can fail after start() returned. Surface the same
      // actionable banner as a synchronous failure, above the existing buttons.
      cameraAttempt++;
      engine.returnToConsent();
      syncScreens(engine.getSnapshot(latestSdkFrame));
      showConsentError(msg);
      resetLiveConsent();
      await endTuneFileIfActive();
    } else {
      showGlobalSdkError(msg);
    }
    if (activeSourceKind === 'sdk') await api.stopLiveCamera().catch(() => {});
  });
  api.onCameraState((state) => {
    updateModeBadges(Boolean(state?.active));
  });
}

// Read-only debug state helper for automated Electron verification
window.__playDeadDebug = {
  getState: () => ({
    source: activeSourceKind,
    phase: lastSnapshot.phase,
    askedFor: lastSnapshot.askedFor,
    warmupStep: lastSnapshot.warmup?.step?.id ?? null,
    warmupDone: Boolean(lastSnapshot.warmup?.done),
    outcome: lastSnapshot.outcome,
    causeOfLife: lastSnapshot.causeOfLife,
    deadDurationText: lastSnapshot.deadDurationText,
    roundElapsed: Math.round(lastSnapshot.roundElapsed * 100) / 100,
    phaseElapsed: Math.round(lastSnapshot.phaseElapsed * 100) / 100,
    pausedWeakSignal: lastSnapshot.pausedWeakSignal,
    practicePart: lastSnapshot.practicePart,
    baselineReady: lastSnapshot.baseline.ready,
    baselinePulseBpm: lastSnapshot.baseline.pulseBpm,
    livePulseBpm: lastSnapshot.baseline.livePulseBpm,
    breathOnlyMode: lastSnapshot.baseline.breathOnlyMode,
    canOfferBreathOnly: lastSnapshot.baseline.canOfferBreathOnly,
    pulseWaitSec: lastSnapshot.baseline.pulseWaitSec,
    breathThreshold: lastSnapshot.baseline.breathThreshold,
    thresholdSource: lastSnapshot.baseline.thresholdSource,
    breathJudgingReady: Boolean(lastSnapshot.signal?.breathJudgingReady),
    faceJudgingReady: Boolean(lastSnapshot.signal?.faceJudgingReady),
    pulseJudgingReady: Boolean(lastSnapshot.signal?.pulseJudgingReady),
    maxObservedHoldSec: lastSnapshot.maxObservedHoldSec,
    holdsSurvived: lastSnapshot.holdsSurvived,
    hasApiKey: bootConfig.hasApiKey,
    telemetryEnabled: bootConfig.telemetryEnabled,
    tuneMode: bootConfig.tuneMode,
    tuneFilePath,
    avgFps: perfStats.avgFps,
    p99FrameMs: perfStats.p99FrameMs,
    worstFrameMs: perfStats.worstFrameMs,
    frameCount: perfStats.frameCount,
    sceneMode: bootConfig.sceneMode,
    activeBearKind,
    fallbackLine,
    bearRound: stage?.getDebugInfo?.() ?? null,
    bearClose: bearCloseScene ? bearCloseScene.getDebugInfo() : null,
    valley: valleyScene ? valleyScene.getDebugInfo() : null,
  }),
};

window.__valleyControl = {
  isLoaded: () => Boolean(valleyScene && valleyScene.loaded),
  setView: (viewOrOpts) => {
    if (!valleyScene) return null;
    valleyScene.setView(viewOrOpts);
    return valleyScene.getDebugInfo();
  },
  setSteppedMode: (flag) => {
    valleyStepped = Boolean(flag);
  },
  stepFixed: (dtSec) => {
    if (!valleyScene) return null;
    valleyScene.stepFixed(dtSec);
    return valleyScene.getDebugInfo();
  },
  resetPerf: () => {
    resetPerfStats();
  },
  getPerf: () => window.__bearCloseControl.getPerf(),
  getInfo: () => (valleyScene ? valleyScene.getDebugInfo() : null),
};

window.__bearCloseControl = {
  isLoaded: () => Boolean(bearCloseScene && bearCloseScene.loaded),
  pose: (opts) => {
    if (!bearCloseScene) return null;
    bearCloseScene.pose(opts);
    return bearCloseScene.getDebugInfo();
  },
  setSteppedMode: (flag) => {
    bearCloseStepped = Boolean(flag);
  },
  stepFixed: (dtSec) => {
    if (!bearCloseScene) return null;
    bearCloseScene.stepFixed(dtSec);
    return bearCloseScene.getDebugInfo();
  },
  resetPerf: () => {
    resetPerfStats();
  },
  getPerf: () => {
    const arr = perfStats.frameDeltasMs;
    const sum = arr.reduce((a, b) => a + b, 0);
    const meanMs = arr.length ? sum / arr.length : 0;
    const sorted = [...arr].sort((a, b) => a - b);
    const p99 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))] : 0;
    return {
      frameCount: perfStats.frameCount,
      sampleCount: arr.length,
      over33ms: arr.filter(ms => ms > 33).length,
      longestFrames: arr.map((ms, i) => ({ frame: i + 1, ms: Number(ms.toFixed(2)) }))
        .sort((a, b) => b.ms - a.ms).slice(0, 5),
      durationMs: Math.round(sum),
      drawingBuffer: [els.canvas.width, els.canvas.height],
      windowSize: [window.innerWidth, window.innerHeight],
      devicePixelRatio: window.devicePixelRatio,
      visibility: document.visibilityState,
      avgFps: meanMs > 0 ? Math.round((1000 / meanMs) * 10) / 10 : 0,
      meanFrameMs: Math.round(meanMs * 100) / 100,
      p99FrameMs: Math.round(p99 * 100) / 100,
      worstFrameMs: perfStats.worstFrameMs,
    };
  },
  getInfo: () => (bearCloseScene ? bearCloseScene.getDebugInfo() : null),
};

// Main 60 fps loop
let lastNow = performance.now();
function tick(now) {
  const dtMs = now - lastNow;
  lastNow = now;

  if (valleyScene) {
    if (!valleyStepped) {
      recordFrameTiming(dtMs);
      const dtSec = Math.min(Math.max(dtMs / 1000, 0.001), 0.1);
      valleyScene.update(dtSec);
    }
    requestAnimationFrame(tick);
    return;
  }

  if (bearCloseScene) {
    if (!bearCloseStepped) {
      recordFrameTiming(dtMs);
      const dtSec = Math.min(Math.max(dtMs / 1000, 0.001), 0.1);
      bearCloseScene.update(dtSec);
    }
    requestAnimationFrame(tick);
    return;
  }

  if (!roundStepped) {
    recordFrameTiming(dtMs);
    stage.env?.pace?.(dtMs);
    const dt = Math.min(Math.max(dtMs / 1000, 0.001), 0.1);
    if (recording) {
      // Judge the exact ticks we save, even if the screen refreshes at 120 or 30 Hz.
      recordingTicks += dt * SESSION_HZ;
      while (recordingTicks >= 1) {
        recordingTicks--;
        advance(1 / SESSION_HZ, recordingTicks < 1);
      }
    } else advance(dt);
  }
  requestAnimationFrame(tick);
}

let roundStepped = false;
function advance(dtSec, draw = true) {
  if (replay && engine.phase !== ROUND_PHASES.RESULT) latestSdkFrame = replay.next();
  const signal = activeSourceKind === 'simulated' ? simSource.step(dtSec,
      roundStepped ? (simSource.elapsedSec + dtSec) * 1000 : Date.now()) : latestSdkFrame;

  if (recording && recording.data.ticks === MAX_TICKS) {
    recording = null;
    saveStatus = 'Recording time limit reached. Recheck to start a new recording.';
  }
  recording?.capture(signal);
  lastSnapshot = engine.step(dtSec, signal);
  if (lastSnapshot.phase === ROUND_PHASES.RESULT) {
    if (recording) void finishRecording();
    if (replay && replay.tick !== replay.data.ticks) throw new Error('Replay ended early');
  }
  flushTuneLogs(dtSec, lastSnapshot);
  stage.update(dtSec, lastSnapshot, draw);
  const cues = stage.drainCues?.();
  sound.update(dtSec, lastSnapshot, cues);
  // The caught attack: once per verdict, cleared by anything that leaves the card.
  const caughtOrCard = [ROUND_PHASES.FAIL_OFFENDED, ROUND_PHASES.FLUSTERED, ROUND_PHASES.RESULT];
  if (attack.active && !caughtOrCard.includes(lastSnapshot.phase)) attack.reset();
  const attackCues = attack.update(dtSec, lastSnapshot, stage.attackSwipe ?? null);
  sound.play(attackCues);
  if (draw) {
    attackOverlay.draw(attack, lastSnapshot.phase === ROUND_PHASES.RESULT);
    syncScreens(lastSnapshot);
  }
  return [...(cues ?? []), ...attackCues];
}

function showFallbackLine(line) {
  fallbackLine = line;
  console.log(`[bear] ${line}`);
  if (els.bearFallbackBanner) {
    els.bearFallbackBanner.textContent = line;
    els.bearFallbackBanner.classList.remove('hidden');
  }
}

async function boot() {
  $('howto').href = HOWTO_URL;
  if (api) {
    bootConfig = await api.getBootConfig();
  }
  if (bootConfig.muted) {
    sound.setMuted(true);
  }
  updateMuteUi();

  // Handle `--scene valley` (snowy river and spruce forest behind one interface)
  if (bootConfig.sceneMode === 'valley') {
    const candidate = new ValleyScene(els.canvas);
    const cap = bootConfig.captureSize;
    const loadRes = await candidate.load({
      width: cap?.width || window.innerWidth,
      height: cap?.height || window.innerHeight,
      pixelRatio: cap ? 1 : Math.min(window.devicePixelRatio || 1, 2),
    });

    if (loadRes.ok) {
      valleyScene = candidate;
      els.screenConsent.classList.add('hidden');
      els.screenStartCheck.classList.add('hidden');
      els.screenTuneWarmup.classList.add('hidden');
      els.screenResult.classList.add('hidden');
      els.topHud.classList.add('hidden');
      els.bottomHud.classList.add('hidden');
      els.bearFallbackBanner?.classList.add('hidden');
      lastNow = performance.now();
      requestAnimationFrame(tick);
      return;
    }

    candidate.dispose();
    showFallbackLine(`Valley failed to load: ${loadRes.reason}`);
  }

  // Handle `--scene bear-close` (our own brown bear close-up behind one interface)
  if (bootConfig.sceneMode === 'bear-close') {
    const candidate = new BearCloseScene(els.canvas);
    const cap = bootConfig.captureSize;
    const loadRes = bootConfig.hasOwnBear
      ? await candidate.load({
          url: '/assets/own/bear.glb',
          width: cap?.width || window.innerWidth,
          height: cap?.height || window.innerHeight,
          pixelRatio: cap ? 1 : Math.min(window.devicePixelRatio || 1, 2),
        })
      : { ok: false, reason: 'assets/own/bear.glb is missing.' };

    if (loadRes.ok) {
      bearCloseScene = candidate;
      activeBearKind = 'own-brown-close';
      els.screenConsent.classList.add('hidden');
      els.screenStartCheck.classList.add('hidden');
      els.screenTuneWarmup.classList.add('hidden');
      els.screenResult.classList.add('hidden');
      els.topHud.classList.add('hidden');
      els.bottomHud.classList.add('hidden');
      els.bearFallbackBanner?.classList.add('hidden');
      lastNow = performance.now();
      requestAnimationFrame(tick);
      return;
    }

    candidate.dispose();
    showFallbackLine(`Using felt bear: ${loadRes.reason}`);
  } else if (bootConfig.sceneMode === 'bear-round' && bootConfig.hasOwnBear) {
    const candidate = new BearRoundScene(els.canvas);
    const cap = bootConfig.captureSize;
    const result = await candidate.load({
      width: cap?.width, height: cap?.height,
      visit: await api?.visit(),
      pixelRatio: cap ? 1 : Math.min(window.devicePixelRatio || 1, 1.5),
    });
    if (result.ok) {
      stage = candidate;
      activeBearKind = 'own-brown-round';
      Object.assign(engine.config, REAL_BEAR_TIMING, { hasVulture:Boolean(stage.visit) });
      if (stage.visit) {
        $('visitors').textContent = 'The bear & the bald eagle';
        $('tagline').textContent = 'Hold your breath when the bear sniffs. Keep your eyes open when the eagle stares.';
      }
      document.body.classList.add('winter-round');
      if (__ROUND_CAPTURE__ && bootConfig.roundCapture) {
        const { installRoundCapture } = await import('../../scripts/round-capture.mjs');
        installRoundCapture({ advance, engine, simSource, stage, startSimulated, stopCameraAndReturnToConsent,
          startReplay: async () => {
            replay = new SessionReplay(await api.loadSession(), engine);
            activeSourceKind = 'replay';
            updateModeBadges(false);
          },
          stepMode: enabled => { roundStepped = enabled; } });
      }
    } else {
      candidate.dispose();
      showFallbackLine(`Using felt bear: ${result.reason}`);
    }
  } else if (!bootConfig.hasOwnBear) {
    showFallbackLine('Using felt bear: assets/own/bear.glb is missing.');
  }

  if (!stage) stage = new TheatreStage(els.canvas);
  attackOverlay.warm(bootConfig.captureSize?.width || innerWidth, bootConfig.captureSize?.height || innerHeight);

  els.tuneConsentNotice.classList.toggle('hidden', !bootConfig.tuneMode && !bootConfig.recordSession);
  if (bootConfig.recordSession) {
    els.tuneBadge.textContent = 'RECORDING SIGNALS';
    els.tuneConsentNotice.textContent = stage.visit
      ? 'Recording mode saves live game readings and timing privately in _/private/ until you delete them. No images or audio. Complete a full round from Start Check. Esc, practice or retry discards an unfinished take.'
      : 'Recording unavailable. Load the bear and eagle before recording.';
  }

  if (bootConfig.hasApiKey && !bootConfig.forceSimulated) {
    const location = bootConfig.keySource === 'keychain' ? 'macOS Keychain' : '.env';
    els.keyStatusRow.textContent = `Presage key found in ${location} · SmartSpectra SDK ${bootConfig.sdkVersion} · Camera off`;
    $('live-confirmation').classList.remove('hidden');
    resetLiveConsent();
  } else {
    els.keyStatusRow.textContent = bootConfig.forceSimulated
      ? 'Key lookup skipped. Play with the keyboard.'
      : 'For live play, set PRESAGE_API_KEY in .env next to package.json and restart.' +
        (bootConfig.platform === 'darwin' ? ' We check Keychain for presage-api-key first.' : '');
    els.btnStartCamera.disabled = true;
  }

  els.btnStartSimulated.disabled = false;
  syncScreens(engine.getSnapshot(latestSdkFrame));
  lastNow = performance.now();
  requestAnimationFrame(tick);
}

boot();
