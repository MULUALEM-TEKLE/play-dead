/**
 * Play Dead — Renderer entry point.
 *
 * Connects the unified SignalFrame stream (either real SmartSpectra SDK via
 * main-process IPC or local SimulatedSignalSource) to BearRoundEngine,
 * TheatreStage (Three.js), SoundEngine, and the storybook paper UI.
 */

import { BearRoundEngine, ROUND_PHASES } from '../game/bear-round.mjs';
import { SimulatedSignalSource } from '../signal/simulated-source.mjs';
import { createEmptySignalFrame } from '../signal/signal-types.mjs';
import { TheatreStage } from '../scene/theatre-stage.mjs';
import { SoundEngine } from '../audio/sound-engine.mjs';

const $ = (id) => document.getElementById(id);

const els = {
  canvas: $('stage-canvas'),
  vignette: $('heartbeat-vignette'),
  topHud: $('top-hud'),
  bottomHud: $('bottom-hud'),
  modeBadge: $('mode-badge'),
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
  btnRetryHud: $('btn-retry-hud'),
  simLegend: $('sim-legend'),
  vitalBreath: $('vital-breath'),
  vitalPulse: $('vital-pulse'),
  vitalQuality: $('vital-quality'),

  // Consent screen
  screenConsent: $('screen-consent'),
  keyStatusRow: $('key-status-row'),
  consentError: $('consent-error'),
  btnStartCamera: $('btn-start-camera'),
  btnStartSimulated: $('btn-start-simulated'),

  // Start Check screen
  screenStartCheck: $('screen-start-check'),
  checkModePill: $('check-mode-pill'),
  chkLight: $('chk-light'),
  chkDistance: $('chk-distance'),
  chkStillness: $('chk-stillness'),
  chkBaseline: $('chk-baseline'),
  chkBaselineDesc: $('chk-baseline-desc'),
  checkHintBar: $('check-hint-bar'),
  baselineProgressFill: $('baseline-progress-fill'),
  baselinePulseVal: $('baseline-pulse-val'),
  baselineBreathVal: $('baseline-breath-val'),
  baselineQualityVal: $('baseline-quality-val'),
  btnBeginRound: $('btn-begin-round'),
  btnBackConsent: $('btn-back-consent'),

  // Result Card
  screenResult: $('screen-result'),
  resultKicker: $('result-kicker'),
  resultTitle: $('result-title'),
  resultCause: $('result-cause'),
  resBaselinePulse: $('res-baseline-pulse'),
  resHolds: $('res-holds'),
  resMaxHold: $('res-max-hold'),
  btnInstantRetry: $('btn-instant-retry'),
  btnRecheck: $('btn-recheck'),
  btnResultConsent: $('btn-result-consent'),
};

const api = window.playDeadApi || null;
const stage = new TheatreStage(els.canvas);
const engine = new BearRoundEngine();
const simSource = new SimulatedSignalSource();
const sound = new SoundEngine({ muted: false });

let activeSourceKind = 'simulated'; // 'sdk' | 'simulated'
let latestSdkFrame = createEmptySignalFrame('sdk', Date.now());
let lastSnapshot = engine.getSnapshot(latestSdkFrame);
let bootConfig = {
  hasApiKey: false,
  sdkVersion: 'unknown',
  telemetryEnabled: false,
  forceSimulated: false,
  muted: false,
};

// Frame timing telemetry (for 60 fps verification)
const perfStats = {
  frameCount: 0,
  frameDeltasMs: [],
  avgFps: 0,
  p99FrameMs: 0,
};

function recordFrameTiming(dtMs) {
  if (dtMs <= 0 || dtMs > 500) return;
  perfStats.frameCount += 1;
  perfStats.frameDeltasMs.push(dtMs);
  if (perfStats.frameDeltasMs.length > 300) {
    perfStats.frameDeltasMs.shift();
  }
  if (perfStats.frameCount % 15 === 0 && perfStats.frameDeltasMs.length > 10) {
    const arr = perfStats.frameDeltasMs;
    const sum = arr.reduce((a, b) => a + b, 0);
    const meanMs = sum / arr.length;
    const sorted = [...arr].sort((a, b) => a - b);
    const p99 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
    perfStats.avgFps = Math.round((1000 / meanMs) * 10) / 10;
    perfStats.p99FrameMs = Math.round(p99 * 10) / 10;
  }
}

function showError(msg) {
  if (!msg) {
    els.consentError.classList.add('hidden');
    els.consentError.textContent = '';
    return;
  }
  els.consentError.textContent = msg;
  els.consentError.classList.remove('hidden');
}

function updateMuteUi() {
  els.btnMute.textContent = sound.muted ? 'Sound: Off' : 'Sound: On';
  els.btnMute.setAttribute('aria-pressed', String(sound.muted));
}

function updateModeBadges(cameraActive) {
  const isSim = activeSourceKind === 'simulated';
  const badgeText = isSim ? 'SIMULATED' : cameraActive ? 'LIVE CAMERA • ON' : 'LIVE CAMERA • STARTING';
  els.modeBadge.textContent = badgeText;
  els.modeBadge.className = `pill ${isSim ? 'pill-sim' : 'pill-live'}`;

  els.checkModePill.textContent = badgeText;
  els.checkModePill.className = `pill ${isSim ? 'pill-sim' : 'pill-live'}`;

  els.btnStopCamera.classList.toggle('hidden', isSim);
  els.simLegend.classList.toggle('hidden', !isSim);
}

async function stopCameraAndReturnToConsent() {
  simSource.stop();
  if (api && activeSourceKind === 'sdk') {
    await api.stopLiveCamera().catch(() => {});
  }
  activeSourceKind = 'simulated';
  latestSdkFrame = createEmptySignalFrame('sdk', Date.now());
  engine.returnToConsent();
  syncScreens(engine.getSnapshot(latestSdkFrame));
}

async function startWithCamera() {
  sound.unlockFromGesture();
  showError('');
  if (!api) {
    showError('Electron bridge is not available.');
    return;
  }
  els.btnStartCamera.disabled = true;
  els.btnStartCamera.textContent = 'Starting Camera...';
  const res = await api.startLiveCamera();
  if (!res || !res.ok) {
    els.btnStartCamera.disabled = !bootConfig.hasApiKey;
    els.btnStartCamera.textContent = 'Consent & Start with Camera';
    showError(res?.error || 'Could not start live camera.');
    return;
  }
  activeSourceKind = 'sdk';
  latestSdkFrame = createEmptySignalFrame('sdk', Date.now());
  engine.beginStartCheck();
  updateModeBadges(true);
}

function startSimulated() {
  sound.unlockFromGesture();
  showError('');
  if (api) {
    api.stopLiveCamera().catch(() => {});
  }
  activeSourceKind = 'simulated';
  simSource.reset();
  simSource.start();
  engine.beginStartCheck();
  updateModeBadges(false);
}

function beginBearRound() {
  sound.unlockFromGesture();
  if (engine.phase !== ROUND_PHASES.START_CHECK || !engine.baseline.ready) return;
  engine.startRound();
}

function retryBearRound() {
  sound.unlockFromGesture();
  engine.retryRound();
}

function setCheckClass(el, state) {
  el.classList.remove('ok', 'bad');
  if (state === true) el.classList.add('ok');
  else if (state === false) el.classList.add('bad');
}

function syncScreens(snap) {
  const phase = snap.phase;
  const isConsent = phase === ROUND_PHASES.CONSENT;
  const isCheck = phase === ROUND_PHASES.START_CHECK;
  const isResult = phase === ROUND_PHASES.RESULT;
  const isPlay = !isConsent && !isCheck && !isResult;

  els.screenConsent.classList.toggle('hidden', !isConsent);
  els.screenStartCheck.classList.toggle('hidden', !isCheck);
  els.screenResult.classList.toggle('hidden', !isResult);

  els.topHud.classList.toggle('hidden', isConsent);
  els.bottomHud.classList.toggle('hidden', isConsent);
  els.promptBanner.classList.toggle('hidden', !isPlay);
  els.btnRetryHud.classList.toggle('hidden', !isPlay);

  updateModeBadges(Boolean(snap.signal?.cameraActive));

  if (isCheck) {
    const b = snap.baseline;
    const sig = snap.signal;
    setCheckClass(els.chkLight, b.lightOk);
    setCheckClass(els.chkDistance, b.distanceOk);
    setCheckClass(els.chkStillness, b.stillnessOk);
    setCheckClass(els.chkBaseline, b.ready ? true : null);

    els.chkBaselineDesc.textContent = b.ready
      ? 'Calm baseline locked.'
      : b.pulseBpm === null
        ? 'Waiting for 12 s pulse baseline & calm breath...'
        : 'Hold steady to lock your calm baseline...';

    els.checkHintBar.textContent = sig?.validation?.hint || 'Checking signal...';
    const progPct = Math.round((b.ready ? 1 : b.steadyProgress * 0.9) * 100);
    els.baselineProgressFill.style.width = `${progPct}%`;

    els.baselinePulseVal.textContent = b.pulseBpm !== null ? `${b.pulseBpm} bpm` : '-- (warming up)';
    els.baselineBreathVal.textContent =
      b.breathRateBpm !== null
        ? `${b.breathRateBpm} /min`
        : sig?.breath?.stable
          ? 'Trace ready'
          : '--';
    els.baselineQualityVal.textContent = `${sig?.overallQuality ?? 0}%`;

    els.btnBeginRound.disabled = !b.ready;
  }

  if (isPlay) {
    const p = snap.prompt;
    els.promptBanner.className = `prompt-banner tone-${p.tone}`;
    els.promptHeadline.textContent = p.headline;
    els.promptSubline.textContent = p.subline;

    if (p.holdRemainingSec !== null && p.holdMaxSec) {
      els.holdBarWrap.classList.remove('hidden');
      const pct = Math.max(0, Math.min(100, (p.holdRemainingSec / p.holdMaxSec) * 100));
      els.holdBarFill.style.width = `${pct}%`;
    } else {
      els.holdBarWrap.classList.add('hidden');
    }

    const showInterest = phase === ROUND_PHASES.CHEST_LISTEN && !snap.pausedWeakSignal;
    els.interestBarWrap.classList.toggle('hidden', !showInterest);
    if (showInterest) {
      els.interestBarFill.style.width = `${Math.round(snap.bearInterest * 100)}%`;
    }
  }

  if (isResult) {
    const passed = snap.outcome === 'passed';
    els.resultKicker.textContent = passed ? 'Survived the Bear' : 'Caught Alive';
    els.resultTitle.textContent = `Dead for ${snap.deadDurationText}.`;
    els.resultCause.textContent = passed
      ? 'The bear bought it and wandered away.'
      : `Cause of life: ${snap.causeOfLife}`;
    els.resultCause.className = `result-cause ${passed ? 'passed' : ''}`;
    els.resBaselinePulse.textContent =
      snap.baseline.pulseBpm !== null ? `${snap.baseline.pulseBpm} bpm` : 'Unavailable';
    els.resHolds.textContent = `${snap.holdsSurvived} / 2`;
    els.resMaxHold.textContent = `${snap.maxObservedHoldSec.toFixed(1)} s`;
  }

  // Shared HUD readouts
  els.timerPill.textContent = snap.deadDurationText;
  const sig = snap.signal;
  if (sig) {
    els.vitalBreath.textContent = !sig.judgingReady
      ? 'Weak'
      : sig.breath.holding
        ? 'Holding'
        : sig.breath.exhaling
          ? 'Exhaling'
          : 'Breathing';
    els.vitalPulse.textContent = sig.pulse.bpm !== null ? `${sig.pulse.bpm} bpm` : '--';
    els.vitalQuality.textContent = `${sig.overallQuality}%`;
  }

  // Heartbeat vignette pulse during CHEST_LISTEN
  const isChest = phase === ROUND_PHASES.CHEST_LISTEN && !snap.pausedWeakSignal;
  els.vignette.style.opacity = isChest ? String(stage.heartbeatGlow * 0.75) : '0';
}

// Wire buttons
els.btnStartCamera.addEventListener('click', startWithCamera);
els.btnStartSimulated.addEventListener('click', startSimulated);
els.btnBeginRound.addEventListener('click', beginBearRound);
els.btnBackConsent.addEventListener('click', stopCameraAndReturnToConsent);
els.btnStopCamera.addEventListener('click', stopCameraAndReturnToConsent);
els.btnInstantRetry.addEventListener('click', retryBearRound);
els.btnRetryHud.addEventListener('click', retryBearRound);
els.btnRecheck.addEventListener('click', () => {
  engine.beginStartCheck();
});
els.btnResultConsent.addEventListener('click', stopCameraAndReturnToConsent);
els.btnMute.addEventListener('click', () => {
  sound.setMuted(!sound.muted);
  updateMuteUi();
});

// Keyboard controls (both global shortcuts and simulated signal inputs)
window.addEventListener('keydown', (event) => {
  if (event.code === 'Escape') {
    if (engine.phase !== ROUND_PHASES.CONSENT) {
      stopCameraAndReturnToConsent();
    }
    return;
  }

  if (event.code === 'Enter') {
    if (engine.phase === ROUND_PHASES.START_CHECK && engine.baseline.ready) {
      event.preventDefault();
      beginBearRound();
      return;
    }
    if (engine.phase === ROUND_PHASES.RESULT) {
      event.preventDefault();
      retryBearRound();
      return;
    }
  }

  if (event.code === 'KeyR' && !event.repeat) {
    if (engine.phase === ROUND_PHASES.RESULT || engine.isActivePlayPhase()) {
      event.preventDefault();
      retryBearRound();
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
  stage.resize(window.innerWidth, window.innerHeight);
});

// Subscribe to main-process SmartSpectra IPC events
if (api) {
  api.onSignalFrame((frame) => {
    latestSdkFrame = frame;
  });
  api.onSdkError((err) => {
    showError(err?.message || 'SmartSpectra SDK error.');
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
    outcome: lastSnapshot.outcome,
    causeOfLife: lastSnapshot.causeOfLife,
    roundElapsed: Math.round(lastSnapshot.roundElapsed * 100) / 100,
    phaseElapsed: Math.round(lastSnapshot.phaseElapsed * 100) / 100,
    pausedWeakSignal: lastSnapshot.pausedWeakSignal,
    baselineReady: lastSnapshot.baseline.ready,
    baselinePulseBpm: lastSnapshot.baseline.pulseBpm,
    maxObservedHoldSec: lastSnapshot.maxObservedHoldSec,
    holdsSurvived: lastSnapshot.holdsSurvived,
    hasApiKey: bootConfig.hasApiKey,
    telemetryEnabled: bootConfig.telemetryEnabled,
    avgFps: perfStats.avgFps,
    p99FrameMs: perfStats.p99FrameMs,
    frameCount: perfStats.frameCount,
  }),
};

// Main 60 fps loop
let lastNow = performance.now();
function tick(now) {
  const dtMs = now - lastNow;
  lastNow = now;
  recordFrameTiming(dtMs);

  const dtSec = Math.min(Math.max(dtMs / 1000, 0.001), 0.1);
  const signal =
    activeSourceKind === 'simulated' ? simSource.step(dtSec, Date.now()) : latestSdkFrame;

  lastSnapshot = engine.step(dtSec, signal);
  stage.update(dtSec, lastSnapshot);
  sound.update(dtSec, lastSnapshot);
  syncScreens(lastSnapshot);

  requestAnimationFrame(tick);
}

async function boot() {
  if (api) {
    bootConfig = await api.getBootConfig();
  }
  if (bootConfig.muted) {
    sound.setMuted(true);
  }
  updateMuteUi();

  if (bootConfig.hasApiKey && !bootConfig.forceSimulated) {
    els.keyStatusRow.textContent = `Presage API key found in macOS Keychain (presage-api-key). SmartSpectra SDK v${bootConfig.sdkVersion} ready with telemetry off. Camera remains off until you click start.`;
    els.btnStartCamera.disabled = false;
  } else {
    els.keyStatusRow.textContent = bootConfig.forceSimulated
      ? 'Started in Simulated mode (Keychain skipped). You can play the full bear round with keys.'
      : 'No Presage API key found in macOS Keychain (presage-api-key). Starting in Simulated mode — add your key to Keychain to enable Live Camera.';
    els.btnStartCamera.disabled = true;
  }

  syncScreens(engine.getSnapshot(latestSdkFrame));
  requestAnimationFrame(tick);
}

boot();
