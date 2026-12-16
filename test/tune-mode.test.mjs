import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

import {
  BearRoundEngine,
  ROUND_PHASES,
  TUNE_WARMUP_STEPS,
  computeBreathThresholdFromCalm,
} from '../src/game/bear-round.mjs';
import { SimulatedSignalSource } from '../src/signal/simulated-source.mjs';
import { analyzeTuneRecords, formatTuneReport } from '../scripts/read-tune.mjs';

const require = createRequire(import.meta.url);
const { TuneLogger, sanitizeTuneRecord } = require('../src/main/tune-logger.cjs');
const { translateSdkError } = require('../src/main/sdk-bridge.cjs');

test('start check sets breath threshold from player own calm breathing', () => {
  const engine = new BearRoundEngine();
  engine.beginStartCheck();

  // Gentle breather (activity ~0.40) -> lower personal threshold than default 0.42
  for (let i = 0; i < 70; i++) {
    engine.step(0.05, {
      source: 'simulated',
      timestampMs: i * 50,
      cameraActive: false,
      validation: { ok: true, code: 'OK', hint: 'Good', lightOk: true, distanceOk: true, stillnessOk: true, faceOk: true },
      breath: { rateBpm: 13, traceValue: 0.2, activity: 0.4, exhaling: false, holding: false, quality: 90, stable: true, warmupProgress: 1 },
      pulse: { bpm: 66, traceValue: 0.2, quality: 90, stable: true, delaySeconds: 12, warmupProgress: 1 },
      face: {
        blink: { detected: false, quality: 90, stable: true },
        smile: { detected: false, score: 0.02, quality: 90, stable: true },
        talk: { detected: false, quality: 90, stable: true },
        stillness: { score: 0.95, quality: 90, stable: true },
      },
      overallQuality: 90,
      judgingReady: true,
    });
  }

  assert.equal(engine.baseline.ready, true);
  assert.equal(engine.baseline.thresholdSource, 'start_check');
  assert.equal(engine.getActiveBreathThreshold(), computeBreathThresholdFromCalm(0.4));
  assert.ok(engine.getActiveBreathThreshold() < 0.3);
});

test('guided 40-second tune warm-up walks all 6 steps and calibrates personal threshold', () => {
  const totalDur = TUNE_WARMUP_STEPS.reduce((a, s) => a + s.durationSec, 0);
  assert.equal(totalDur, 40);

  const engine = new BearRoundEngine();
  const sim = new SimulatedSignalSource({ calmPulseBpm: 67 });
  sim.start();
  engine.beginTuneWarmup();

  const seenSteps = new Set();
  let t = 0;
  while (!engine.warmup.done && t < 50) {
    const curStep = TUNE_WARMUP_STEPS[engine.warmup.stepIndex];
    if (curStep) seenSteps.add(curStep.id);

    sim.setKeyState('Space', curStep?.kind === 'hold');
    sim.setKeyState('KeyS', curStep?.kind === 'smile');
    sim.setKeyState('KeyT', curStep?.kind === 'talk');

    const frame = sim.step(0.1, t * 1000);
    engine.step(0.1, frame);
    t += 0.1;
  }

  assert.equal(engine.warmup.done, true);
  assert.deepEqual(
    [...seenSteps],
    ['breathe_1', 'hold_1', 'breathe_2', 'hold_2', 'smile', 'talk'],
  );
  assert.equal(engine.baseline.thresholdSource, 'tune_warmup');
  assert.ok(engine.warmup.breatheMedian > 0.5);
  assert.ok(engine.warmup.holdMedian < 0.15);
  assert.ok(engine.warmup.smilePeak > 0.8);
  assert.ok(engine.warmup.talkDetectedCount > 10);
  assert.ok(engine.getActiveBreathThreshold() > engine.warmup.holdMedian);
  assert.ok(engine.getActiveBreathThreshold() < engine.warmup.breatheMedian);
});

test('TuneLogger writes nothing when disabled and strips images/landmarks/keys when enabled', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pd-tune-test-'));
  try {
    // Normal mode (`enabled: false`): must never create directory or write files!
    const normalDir = path.join(tmpDir, 'normal');
    const normalLogger = new TuneLogger({ enabled: false, baseDir: normalDir });
    const startRes = normalLogger.startRun('simulated');
    assert.equal(startRes.active, false);
    assert.equal(normalLogger.write({ phase: 'approach' }), false);
    normalLogger.close();
    assert.equal(fs.existsSync(normalDir), false);

    // Tune mode (`enabled: true`): writes strictly whitelisted numeric JSONL!
    const tuneDir = path.join(tmpDir, 'tune');
    const tuneLogger = new TuneLogger({ enabled: true, baseDir: tuneDir });
    const activeRes = tuneLogger.startRun('simulated');
    assert.equal(activeRes.active, true);

    const poisoned = {
      tMs: 1200,
      event: 'sample',
      source: 'simulated',
      phase: 'sniff_1',
      askedFor: 'hold_breath',
      apiKey: 'SECRET_SHOULD_NEVER_APPEAR',
      frameImage: 'data:image/png;base64,AAAA',
      landmarks: [{ x: 100, y: 200 }],
      breath: { state: 'holding', rawTrace: 0.012, activity: 0.04, exhaling: false, holding: true, threshold: 0.38, quality: 92, stable: true },
      pulse: { bpm: 68, baselineBpm: 68, deltaBpm: 0, quality: 90, stable: true },
      quality: { overall: 92, judgingReady: true, validationCode: 'OK' },
      face: { blink: false, blinkQuality: 92, smile: false, smileScore: 0.03, smileQuality: 92, talk: false, talkQuality: 92, stillness: 0.96 },
    };

    const sanitized = sanitizeTuneRecord(poisoned, 0);
    const serialized = JSON.stringify(sanitized);
    assert.equal(serialized.includes('SECRET_SHOULD_NEVER_APPEAR'), false);
    assert.equal(serialized.includes('frameImage'), false);
    assert.equal(serialized.includes('landmarks'), false);

    assert.equal(tuneLogger.write(poisoned), true);
    tuneLogger.close();

    const content = fs.readFileSync(activeRes.filePath, 'utf8').trim();
    const parsed = JSON.parse(content);
    assert.equal(parsed.phase, 'sniff_1');
    assert.equal(parsed.breath.activity, 0.04);
    assert.equal(parsed.apiKey, undefined);
    assert.equal(parsed.landmarks, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('translateSdkError gives plain-English guidance for permission, network, key, and quota failures', () => {
  assert.match(translateSdkError('PERMISSION_DENIED'), /System Settings/i);
  assert.match(translateSdkError(5, 'network down'), /internet/i);
  assert.match(translateSdkError(2, 'invalid key'), /refused the API key/i);
  assert.match(translateSdkError(4, 'no credits'), /quota or credits/i);
  assert.match(translateSdkError(7, 'busy'), /camera could not open/i);
});

test('read-tune analyzer computes separation, lag, weak time, and flags wrong judgements', () => {
  const records = [];
  // 20 breathe samples (t = 0..1900 ms)
  for (let i = 0; i < 20; i++) {
    records.push({
      tMs: i * 100,
      event: 'sample',
      source: 'simulated',
      phase: 'tune_warmup',
      askedFor: 'breathe_normally',
      breath: { activity: 0.72, rawTrace: Math.sin(i * 0.4), exhaling: i % 4 === 0, holding: false, threshold: 0.4 },
      pulse: { bpm: i >= 5 ? 68 : null, stable: i >= 8 },
      quality: { overall: 92, judgingReady: true, validationCode: 'OK' },
      face: { smileScore: 0.04, talk: false },
    });
  }
  // 20 hold samples (t = 2000..3900 ms), with a 0.3 s reading lag before dropping low
  for (let i = 0; i < 20; i++) {
    const tMs = 2000 + i * 100;
    const lagged = i < 3;
    records.push({
      tMs,
      event: 'sample',
      source: 'simulated',
      phase: 'sniff_1',
      askedFor: 'hold_breath',
      breath: { activity: lagged ? 0.65 : 0.05, rawTrace: 0.01, exhaling: false, holding: !lagged, threshold: 0.4 },
      pulse: { bpm: 68, stable: true },
      quality: { overall: 92, judgingReady: true, validationCode: 'OK' },
      face: { smileScore: 0.03, talk: false },
    });
  }
  // 5 weak-signal samples (t = 4000..4400 ms)
  for (let i = 0; i < 5; i++) {
    records.push({
      tMs: 4000 + i * 100,
      event: 'sample',
      source: 'simulated',
      phase: 'sniff_1',
      askedFor: 'paused_weak_signal',
      breath: { activity: 0.8, rawTrace: 0.3, exhaling: true, holding: false, threshold: 0.4 },
      pulse: { bpm: 68, stable: false },
      quality: { overall: 18, judgingReady: false, validationCode: 'TOO_DARK' },
      face: { smileScore: 0.03, talk: false },
    });
  }
  // Inject a deliberate wrong judgement (fail while weak signal!) to verify detector catches it
  records.push({
    tMs: 4200,
    event: 'judgement',
    source: 'simulated',
    phase: 'sniff_1',
    askedFor: 'paused_weak_signal',
    breath: { activity: 0.8, exhaling: true, holding: false, threshold: 0.4 },
    quality: { overall: 18, judgingReady: false, validationCode: 'TOO_DARK' },
    judgement: { outcome: 'fail', reason: 'breathed on the bear.', metricValue: 0.8, threshold: 0.4 },
  });

  const summary = analyzeTuneRecords(records);
  assert.equal(summary.separationVerdict, 'CLEAR');
  assert.ok(summary.separationGap > 0.5);
  assert.equal(summary.delay.toHoldSec.median, 0.3);
  assert.ok(summary.weakSignal.seconds >= 0.4);
  assert.ok(summary.wrongJudgements.length >= 1);

  const text = formatTuneReport(summary, 'test.jsonl');
  assert.match(text, /Breath vs Hold Separation/);
  assert.match(text, /Reading Delay/);
  assert.match(text, /Flagged Wrong Judgements/);
});
