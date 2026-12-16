import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { SmartSpectraSignalMapper } from '../src/signal/sdk-mapper.mjs';
import { SimulatedSignalSource } from '../src/signal/simulated-source.mjs';
import { PULSE_WINDOW_SECONDS } from '../src/signal/signal-types.mjs';

const require = createRequire(import.meta.url);
const { MainSdkBridge, sanitizeErrorMessage } = require('../src/main/sdk-bridge.cjs');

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

  // After 12 s warm-up, stable pulse & face expression decode cleanly.
  mapper.onMetrics(
    {
      cardio: { pulseRate: [{ value: 64.4, confidence: 76, stable: true, timestamp: 13_000_000 }] },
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
  assert.equal(readyFrame.pulse.stable, true);
  assert.equal(readyFrame.face.blink.detected, true);
  assert.equal(readyFrame.face.smile.detected, true);
  assert.equal(readyFrame.face.talk.detected, false);
  assert.equal(readyFrame.judgingReady, true);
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
