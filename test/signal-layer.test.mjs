import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { SmartSpectraSignalMapper } from '../src/signal/sdk-mapper.mjs';
import { SimulatedSignalSource } from '../src/signal/simulated-source.mjs';
import { PULSE_WINDOW_SECONDS } from '../src/signal/signal-types.mjs';

const require = createRequire(import.meta.url);
const { MainSdkBridge, sanitizeErrorMessage, translateSdkError } = require('../src/main/sdk-bridge.cjs');

test('a model HTTP 402 stops the SDK and survives a following terminal error', async () => {
  const reason = 'Your Presage key has no credits left. Add credits at physiology.presagetech.com, or play in simulated mode.';
  const listeners = {}, errors = [], teardown = [];
  const core = {
    breathingMetrics: [], cardioMetrics: [], faceMetrics: [],
    CameraSelection: {}, SmartSpectraLogLevel: {}, ProcessingStatus: { kStarting: 2, kRunning: 3 },
    SmartSpectraSDK: class {
      static availableCameras() { return []; }
      on(name, handler) { listeners[name] = handler; }
      useCamera() {}
      start() { listeners.processingStatus(2); }
      async stopAsync() { teardown.push('stop'); }
      async destroy() { teardown.push('destroy'); }
    },
  };
  const bridge = new MainSdkBridge('stub-only', () => ({ core }));
  try {
    const result = await bridge.startCameraSession({ onError: e => errors.push(e) });
    assert.equal(result.ok, true);
    listeners.error(5, 'phasic-bp-inference metadata: HTTP 402 for API key stub-only', true);
    listeners.processingStatus(5);
    listeners.error(8, 'SmartSpectra reached a terminal state', false);
    assert.equal(bridge.active, false);
    assert.equal(bridge.emitTimer, null);
    assert.deepEqual(errors.map(e => e.message), [reason]);
    assert.ok(!JSON.stringify(errors).includes('stub-only'));
    assert.equal(translateSdkError(2, 'expressions-inference: Insufficient credits'), reason);
    assert.equal(translateSdkError(4), reason);
    assert.equal(translateSdkError(402), reason);
    await bridge._stoppingPromise;
    assert.deepEqual(teardown, ['stop', 'destroy']);
  } finally {
    await bridge.shutdown();
  }
});

test('simulated source and SDK mapper emit identical SignalFrame top-level contract', () => {
  const sim = new SimulatedSignalSource();
  sim.start();
  const simFrame = sim.step(0.1, 1000);

  const mapper = new SmartSpectraSignalMapper();
  mapper.setCameraActive(true, 0);
  mapper.onValidationStatus(0, 'OK', 500);
  const sdkFrame = mapper.getFrame(1000);

  assert.deepEqual(Object.keys(simFrame).sort(), Object.keys(sdkFrame).sort());
  assert.deepEqual(Object.keys(simFrame.breath).sort(), Object.keys(sdkFrame.breath).sort());
  assert.deepEqual(Object.keys(simFrame.pulse).sort(), Object.keys(sdkFrame.pulse).sort());
  assert.deepEqual(Object.keys(simFrame.face).sort(), Object.keys(sdkFrame.face).sort());
  assert.equal(simFrame.source, 'simulated');
  assert.equal(sdkFrame.source, 'sdk');
  assert.equal(simFrame.pulse.delaySeconds, PULSE_WINDOW_SECONDS);
  assert.equal(sdkFrame.pulse.delaySeconds, PULSE_WINDOW_SECONDS);
});

test('SDK mapper never invents pulse before confidence > 0 and maps real protobuf payloads', () => {
  const mapper = new SmartSpectraSignalMapper();
  mapper.setCameraActive(true, 0);
  mapper.onValidationStatus(0, 'Good', 1000);

  // Zero-confidence warm-up samples must keep pulse bpm null.
  mapper.onMetrics(
    {
      cardio: { pulseRate: [{ value: 72, confidence: 0, stable: false, timestamp: 2_000_000 }] },
      breathing: {
        rate: [{ value: 15, confidence: 0, stable: false, timestamp: 2_000_000 }],
        upperTrace: Array.from({ length: 20 }, (_, i) => ({
          value: Math.sin(i * 0.4) * 0.5,
          stable: true,
          timestamp: (i + 1) * 33_000,
        })),
      },
    },
    2000,
  );

  const warmFrame = mapper.getFrame(2000);
  assert.equal(warmFrame.pulse.bpm, null, 'Must never invent a pulse value at 0 confidence');
  assert.ok(warmFrame.breath.activity > 0.25, 'Chest trace should register active breathing fast');

  // After 12 s warm-up, stable pulse & face expression decode cleanly (with fresh breath trace).
  mapper.onMetrics(
    {
      breathing: {
        upperTrace: Array.from({ length: 10 }, (_, i) => ({
          value: Math.sin(i * 0.4) * 0.5,
          stable: true,
          timestamp: 12_600_000 + i * 33_000,
        })),
      },
      cardio: {
        pulseRate: [{ value: 64.4, confidence: 76, stable: true, timestamp: 13_000_000 }],
        arterialPressureTrace: [{ value: 0.42, confidence: 76, stable: true, timestamp: 13_000_000 }],
      },
      face: {
        blinking: [{ detected: true, stable: true, timestamp: 13_000_000 }],
        talking: [{ detected: false, stable: true, timestamp: 13_000_000 }],
        expression: [{ stable: true, timestamp: 13_000_000, scores: [{ type: 5, confidence: 82 }] }],
      },
    },
    13000,
  );

  const readyFrame = mapper.getFrame(13000);
  assert.equal(readyFrame.pulse.bpm, 64);
  assert.equal(readyFrame.pulse.rawValue, 64.4);
  assert.equal(readyFrame.pulse.rawConfidence, 76);
  assert.equal(readyFrame.pulse.rawStable, true);
  assert.equal(readyFrame.pulse.stable, true);
  assert.equal(readyFrame.face.blink.detected, true);
  assert.equal(readyFrame.face.smile.detected, true);
  assert.equal(readyFrame.face.talk.detected, false);
  assert.equal(readyFrame.judgingReady, true);
  assert.equal(readyFrame.breathJudgingReady, true);
  assert.equal(readyFrame.faceJudgingReady, true);
  assert.equal(readyFrame.pulseJudgingReady, true);
  assert.equal(readyFrame.diagnostics.groupCounts.cardioPulseRate, 2);
  assert.equal(readyFrame.diagnostics.groupCounts.cardioPulseRateNonZeroConf, 1);
  assert.equal(readyFrame.diagnostics.groupCounts.cardioApTrace, 1);
  assert.equal(readyFrame.diagnostics.groupCounts.cardioApTraceNonZeroConf, 1);
});

test('short faults (< 1 s) do not pause judging; chest-only loss keeps face & pulse ready', () => {
  const mapper = new SmartSpectraSignalMapper();
  mapper.setCameraActive(true, 0);
  mapper.onValidationStatus(0, 'OK', 1000);
  mapper.onMetrics(
    {
      breathing: {
        rate: [{ value: 14, confidence: 36, stable: false, timestamp: 1_500_000 }],
        upperTrace: Array.from({ length: 12 }, (_, i) => ({
          value: Math.sin(i * 0.5) * 0.6,
          stable: true,
          timestamp: 1_100_000 + i * 33_000,
        })),
      },
      cardio: { pulseRate: [{ value: 68, confidence: 80, stable: true, timestamp: 1_500_000 }] },
      face: {
        expression: [{ stable: true, timestamp: 1_500_000, scores: [{ type: 5, confidence: 10 }] }],
      },
    },
    1500,
  );

  // OK validation with periodic breathing-rate conf=36 must stay ready when chest trace is fresh!
  const okFrame = mapper.getFrame(1500);
  assert.equal(okFrame.breathJudgingReady, true);
  assert.equal(okFrame.faceJudgingReady, true);
  assert.equal(okFrame.pulseJudgingReady, true);

  // Short CHEST_NOT_VISIBLE glitch (600 ms < 1000 ms grace) must NOT pause breath judging.
  mapper.onValidationStatus(7, 'Chest not visible', 2000);
  const shortGlitch = mapper.getFrame(2600);
  assert.equal(shortGlitch.breathJudgingReady, true);
  assert.equal(shortGlitch.faceJudgingReady, true);

  // Sustained CHEST_NOT_VISIBLE (1200 ms >= 1000 ms) pauses breath, keeps face & pulse ready!
  const longChestLoss = mapper.getFrame(3200);
  assert.equal(longChestLoss.breathJudgingReady, false);
  assert.equal(longChestLoss.faceJudgingReady, true);
  assert.equal(longChestLoss.pulseJudgingReady, true);

  // Sustained EXCESSIVE_MOTION (>= 1000 ms) pauses both breath and face.
  mapper.onValidationStatus(12, 'Excessive motion', 4000);
  const shortMotion = mapper.getFrame(4600);
  assert.equal(shortMotion.faceJudgingReady, true);
  const longMotion = mapper.getFrame(5100);
  assert.equal(longMotion.faceJudgingReady, false);
  assert.equal(longMotion.breathJudgingReady, false);

  // Diagnostics track FPS, frame size, frames sent/dropped, and SDK error code.
  mapper.onVideoFrameMeta(1280, 720);
  for (let i = 0; i < 10; i++) {
    mapper.onFrameSentThrough(i !== 5, 6_000_000 + i * 33_333, 6000 + i * 33);
  }
  mapper.onSdkError(14);
  const diagFrame = mapper.getFrame(6400);
  assert.equal(diagFrame.diagnostics.frameWidth, 1280);
  assert.equal(diagFrame.diagnostics.frameHeight, 720);
  assert.ok(diagFrame.diagnostics.measuredFps >= 25 && diagFrame.diagnostics.measuredFps <= 35);
  assert.equal(diagFrame.diagnostics.framesSentThrough, 9);
  assert.equal(diagFrame.diagnostics.framesDropped, 1);
  assert.equal(diagFrame.diagnostics.lastErrorCode, 14);
});

test('simulated source responds to breath hold, face keys, pulse keys, and weak-signal toggle', () => {
  const sim = new SimulatedSignalSource({ calmPulseBpm: 70, pulseLagSeconds: 1.0 });
  sim.start();

  // Warm up pulse
  let f = null;
  for (let i = 0; i < 40; i++) f = sim.step(0.1, i * 100);
  assert.equal(f.judgingReady, true);
  assert.ok(f.breath.activity > 0.3);

  // Hold Space -> breath flattens
  sim.setKeyState('Space', true);
  for (let i = 0; i < 15; i++) f = sim.step(0.05, 5000 + i * 50);
  assert.equal(f.breath.holding, true);
  assert.ok(f.breath.activity < 0.2);

  // Release Space -> exhale puff
  sim.setKeyState('Space', false);
  f = sim.step(0.05, 6000);
  assert.equal(f.breath.exhaling, true);

  // Face keys & pulse up/down
  sim.setKeyState('KeyB', true);
  sim.setKeyState('KeyS', true);
  sim.setKeyState('KeyT', true);
  sim.setKeyState('ArrowUp', true);
  sim.setKeyState('ArrowUp', true);
  for (let i = 0; i < 20; i++) f = sim.step(0.1, 6100 + i * 100);
  assert.equal(f.face.blink.detected, true);
  assert.equal(f.face.smile.detected, true);
  assert.equal(f.face.talk.detected, true);
  assert.ok(f.pulse.bpm > 74);

  // Weak signal toggle drops judgingReady
  sim.setKeyState('KeyQ', true);
  f = sim.step(0.05, 9000);
  assert.equal(f.judgingReady, false);
});

test('MainSdkBridge enforces telemetry off and never exposes or logs secret key', async () => {
  const fakeSecret = 'sk_test_never_leak_9999';
  const bridge = new MainSdkBridge(fakeSecret);
  assert.equal(bridge.hasApiKey(), true);
  assert.equal(JSON.stringify(bridge).includes(fakeSecret), false);
  assert.equal(sanitizeErrorMessage(`auth failed for ${fakeSecret}`, fakeSecret).includes(fakeSecret), false);

  const probe = await bridge.verifySdkBindingWithoutCamera();
  assert.equal(probe.sdkLoaded, true);
  assert.equal(probe.telemetryEnabled, false);
  assert.equal(probe.cameraOpened, false);
  await bridge.shutdown();
  assert.equal(bridge.hasApiKey(), false);
});
