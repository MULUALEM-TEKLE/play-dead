import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BearRoundEngine,
  MAX_HOLD_SECONDS,
  ROUND_PHASES,
  formatDeadDuration,
} from '../src/game/bear-round.mjs';
import { SimulatedSignalSource } from '../src/signal/simulated-source.mjs';
import { buildValidationState } from '../src/signal/signal-types.mjs';

function makeSignal(overrides = {}) {
  const base = {
    source: 'simulated',
    timestampMs: 1000,
    cameraActive: false,
    validation: buildValidationState('OK', 'Steady.'),
    breath: {
      rateBpm: 14,
      traceValue: 0,
      activity: 0.05,
      exhaling: false,
      holding: true,
      quality: 92,
      stable: true,
      warmupProgress: 1,
    },
    pulse: {
      bpm: 68,
      traceValue: 0.2,
      quality: 90,
      stable: true,
      delaySeconds: 12,
      warmupProgress: 1,
    },
    face: {
      blink: { detected: false, quality: 90, stable: true },
      smile: { detected: false, score: 0.02, quality: 90, stable: true },
      talk: { detected: false, quality: 90, stable: true },
      stillness: { score: 0.96, quality: 90, stable: true },
    },
    overallQuality: 91,
    judgingReady: true,
  };
  return {
    ...base,
    ...overrides,
    validation: { ...base.validation, ...(overrides.validation || {}) },
    breath: { ...base.breath, ...(overrides.breath || {}) },
    pulse: { ...base.pulse, ...(overrides.pulse || {}) },
    face: { ...base.face, ...(overrides.face || {}) },
  };
}

function stepSeconds(engine, totalSec, dt, signalFn) {
  const steps = Math.ceil(totalSec / dt);
  let snap = null;
  for (let i = 0; i < steps; i += 1) {
    const sig = typeof signalFn === 'function' ? signalFn(engine, i * dt) : signalFn;
    snap = engine.step(dt, sig);
  }
  return snap;
}

test('breath at the wrong time (during SNIFF_1) fails with offended bear', () => {
  const engine = new BearRoundEngine();
  engine.startRound({ pulseBpm: 68, breathRateBpm: 14 });

  // Advance calmly through APPROACH and SNIFF_1_WARN into SNIFF_1.
  let guard = 0;
  while (engine.phase !== ROUND_PHASES.SNIFF_1 && guard++ < 400) {
    engine.step(0.05, makeSignal({ breath: { activity: 0.65, exhaling: true, holding: false } }));
  }
  assert.equal(engine.phase, ROUND_PHASES.SNIFF_1);

  // Exhale onto the bear's nose during SNIFF_1 -> must fail!
  stepSeconds(
    engine,
    0.8,
    0.05,
    makeSignal({ breath: { activity: 0.85, exhaling: true, holding: false } }),
  );
  assert.equal(engine.phase, ROUND_PHASES.FAIL_OFFENDED);
  assert.equal(engine.outcome, 'failed');
  assert.match(engine.causeOfLife, /breathed on the bear/i);

  // Offended animation settles into RESULT card.
  stepSeconds(engine, 2.5, 0.05, makeSignal());
  assert.equal(engine.phase, ROUND_PHASES.RESULT);
  assert.equal(engine.outcome, 'failed');
});

test('breathing during APPROACH and BREATHE_PAUSE passes safely; calm full round passes', () => {
  const engine = new BearRoundEngine();
  const sim = new SimulatedSignalSource({ calmPulseBpm: 66 });
  sim.start();

  // Calibrate via start check first.
  engine.beginStartCheck();
  let t = 0;
  while (!engine.baseline.ready && t < 15) {
    const frame = sim.step(0.05, t * 1000);
    engine.step(0.05, frame);
    t += 0.05;
  }
  assert.equal(engine.baseline.ready, true, 'Start check should calibrate calm baseline');
  assert.ok(engine.baseline.pulseBpm !== null, 'Calm pulse baseline captured');

  engine.startRound();

  let sawBreathePause1 = false;
  let sawChestListen = false;
  let sawBreathePause2 = false;
  let sawSniff1 = false;
  let sawSniff2 = false;
  let maxHoldObserved = 0;

  let elapsed = 0;
  while (engine.phase !== ROUND_PHASES.RESULT && elapsed < 90) {
    const shouldHold =
      engine.phase === ROUND_PHASES.SNIFF_1_WARN ||
      engine.phase === ROUND_PHASES.SNIFF_1 ||
      engine.phase === ROUND_PHASES.SNIFF_2_WARN ||
      engine.phase === ROUND_PHASES.SNIFF_2;

    sim.setKeyState('Space', shouldHold);
    const frame = sim.step(0.05, (t + elapsed) * 1000);
    const snap = engine.step(0.05, frame);

    if (snap.phase === ROUND_PHASES.SNIFF_1) sawSniff1 = true;
    if (snap.phase === ROUND_PHASES.BREATHE_PAUSE_1) sawBreathePause1 = true;
    if (snap.phase === ROUND_PHASES.CHEST_LISTEN) sawChestListen = true;
    if (snap.phase === ROUND_PHASES.BREATHE_PAUSE_2) sawBreathePause2 = true;
    if (snap.phase === ROUND_PHASES.SNIFF_2) sawSniff2 = true;
    if (snap.currentHoldWindowSec > maxHoldObserved) {
      maxHoldObserved = snap.currentHoldWindowSec;
    }

    elapsed += 0.05;
  }

  assert.equal(engine.phase, ROUND_PHASES.RESULT);
  assert.equal(engine.outcome, 'passed');
  assert.equal(sawSniff1, true);
  assert.equal(sawBreathePause1, true);
  assert.equal(sawChestListen, true);
  assert.equal(sawBreathePause2, true);
  assert.equal(sawSniff2, true);
  assert.equal(engine.holdsSurvived, 2);
  assert.ok(
    maxHoldObserved <= MAX_HOLD_SECONDS,
    `No hold may exceed ${MAX_HOLD_SECONDS}s (got ${maxHoldObserved}s)`,
  );
  assert.ok(engine.maxObservedHoldSec <= MAX_HOLD_SECONDS);
});

test('weak signal pauses judging and never fails the player while weak', () => {
  const engine = new BearRoundEngine();
  engine.startRound({ pulseBpm: 68, breathRateBpm: 14 });

  // Advance into SNIFF_1.
  while (engine.phase !== ROUND_PHASES.SNIFF_1) {
    engine.step(0.05, makeSignal());
  }

  // Drop signal quality while exhaling -> judging MUST pause, never fail!
  const weakExhale = makeSignal({
    validation: buildValidationState('TOO_DARK', 'Add light.'),
    breath: { activity: 0.95, exhaling: true, holding: false, quality: 12, stable: false },
    overallQuality: 15,
    judgingReady: false,
  });

  const snap = stepSeconds(engine, 2.0, 0.05, weakExhale);
  assert.equal(snap.pausedWeakSignal, true);
  assert.notEqual(engine.outcome, 'failed');
  assert.ok(engine.weakSignalPauseCount >= 1);
  // Safety check: pausing during a hold must release hold timer so resume never traps >8s.
  assert.equal(engine.currentHoldWindowSec, 0);
});

test('no hold ever exceeds 8 seconds even if configured higher or interrupted', () => {
  // Even if caller passes 14 s by mistake, constructor clamps to 8.0 s.
  const engine = new BearRoundEngine({ sniff1HoldSec: 14, sniff2HoldSec: 20 });
  engine.startRound({ pulseBpm: 70, breathRateBpm: 13 });

  while (engine.phase !== ROUND_PHASES.SNIFF_1) {
    engine.step(0.05, makeSignal());
  }

  // Hold calmly through SNIFF_1 and verify it exits <= 8.0 s.
  let holdDuration = 0;
  while (engine.phase === ROUND_PHASES.SNIFF_1 && holdDuration < 12) {
    engine.step(0.05, makeSignal());
    holdDuration += 0.05;
  }
  assert.equal(engine.phase, ROUND_PHASES.BREATHE_PAUSE_1);
  assert.ok(holdDuration <= MAX_HOLD_SECONDS + 0.06);
  assert.ok(engine.maxObservedHoldSec <= MAX_HOLD_SECONDS);
});

test('pulse check compares to player own baseline: calmer drains faster, sustained high fails', () => {
  // 1. Calmer pulse than baseline finishes CHEST_LISTEN faster than elevated pulse.
  const calmEngine = new BearRoundEngine();
  calmEngine.startRound({ pulseBpm: 80, breathRateBpm: 14 });
  while (calmEngine.phase !== ROUND_PHASES.CHEST_LISTEN) {
    calmEngine.step(0.05, makeSignal({ pulse: { bpm: 80 } }));
  }
  let calmSec = 0;
  while (calmEngine.phase === ROUND_PHASES.CHEST_LISTEN && calmSec < 25) {
    // 72 bpm is 8 bpm BELOW player's own 80 bpm baseline!
    calmEngine.step(0.05, makeSignal({ pulse: { bpm: 72 } }));
    calmSec += 0.05;
  }

  const elevatedEngine = new BearRoundEngine();
  elevatedEngine.startRound({ pulseBpm: 80, breathRateBpm: 14 });
  while (elevatedEngine.phase !== ROUND_PHASES.CHEST_LISTEN) {
    elevatedEngine.step(0.05, makeSignal({ pulse: { bpm: 80 } }));
  }
  let elevatedSec = 0;
  while (elevatedEngine.phase === ROUND_PHASES.CHEST_LISTEN && elevatedSec < 25) {
    // 90 bpm is +10 bpm above baseline (within grace, slower drain).
    elevatedEngine.step(0.05, makeSignal({ pulse: { bpm: 90 } }));
    elevatedSec += 0.05;
  }
  assert.ok(
    calmSec < elevatedSec,
    `Calmer pulse (${calmSec.toFixed(1)}s) must lose bear interest faster than elevated (${elevatedSec.toFixed(1)}s)`,
  );

  // 2. Sustained spike well above player's own baseline fails with heart message.
  const spikeEngine = new BearRoundEngine();
  spikeEngine.startRound({ pulseBpm: 65, breathRateBpm: 14 });
  while (spikeEngine.phase !== ROUND_PHASES.CHEST_LISTEN) {
    spikeEngine.step(0.05, makeSignal({ pulse: { bpm: 65 } }));
  }
  // Brief 1 s spike should NOT fail (respects 12 s pulse delay fairness).
  stepSeconds(spikeEngine, 1.0, 0.05, makeSignal({ pulse: { bpm: 88 } }));
  assert.equal(spikeEngine.phase, ROUND_PHASES.CHEST_LISTEN);

  // Sustained 3.2 s spike well above baseline fails.
  stepSeconds(spikeEngine, 3.2, 0.05, makeSignal({ pulse: { bpm: 88 } }));
  assert.equal(spikeEngine.phase, ROUND_PHASES.FAIL_OFFENDED);
  assert.match(spikeEngine.causeOfLife, /heart gave you away/i);
});

test('smile and talk during close inspection trigger funny causes of life and instant retry works', () => {
  const engine = new BearRoundEngine();
  engine.startRound({ pulseBpm: 68, breathRateBpm: 14 });
  while (engine.phase !== ROUND_PHASES.SNIFF_1) {
    engine.step(0.05, makeSignal());
  }

  stepSeconds(
    engine,
    0.6,
    0.05,
    makeSignal({ face: { smile: { detected: true, score: 0.9, quality: 90, stable: true } } }),
  );
  assert.equal(engine.phase, ROUND_PHASES.FAIL_OFFENDED);
  assert.match(engine.causeOfLife, /smiled at the bear/i);

  // Instant retry returns straight to APPROACH with baseline intact.
  engine.retryRound();
  assert.equal(engine.phase, ROUND_PHASES.APPROACH);
  assert.equal(engine.outcome, null);
  assert.equal(engine.baseline.pulseBpm, 68);
});

test('formatDeadDuration uses seconds under 60 s and minutes only from 60 s', () => {
  assert.equal(formatDeadDuration(0), '0 seconds');
  assert.equal(formatDeadDuration(1), '1 second');
  assert.equal(formatDeadDuration(39), '39 seconds');
  assert.equal(formatDeadDuration(59), '59 seconds');
  assert.equal(formatDeadDuration(60), '1 min 0 s');
  assert.equal(formatDeadDuration(102), '1 min 42 s');
});
