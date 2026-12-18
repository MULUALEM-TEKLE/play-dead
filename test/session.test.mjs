import assert from 'node:assert/strict';
import test from 'node:test';
import { BearRoundEngine, ROUND_PHASES as P } from '../src/game/bear-round.mjs';
import { REAL_BEAR_TIMING } from '../src/scene/bear-round-scene.mjs';
import { SessionRecorder, cleanSession } from '../src/signal/session.mjs';
import { SimulatedSignalSource } from '../src/signal/simulated-source.mjs';
import { replaySession } from '../scripts/replay-round.mjs';

// Simulate IPC updates at 30 Hz. Feed the original signal objects directly
// into the live judge and compare against replay after a JSON round trip.
function record(outcome, breathOnly = false) {
  const engine = new BearRoundEngine({ ...REAL_BEAR_TIMING, hasVulture: true });
  const source = new SimulatedSignalSource();
  const recorder = new SessionRecorder();
  source.start();
  engine.beginStartCheck();
  let message, lostTicks = 0;
  const start = breathOnly ? 46 * 60 : 240;
  for (let tick = 0; tick < start + 10000 && engine.phase !== P.RESULT; tick++) {
    if (tick === start) {
      if (breathOnly) {
        assert.ok(engine.baseline.pulseTimedOut);
        engine.enableBreathOnlyMode();
      }
      assert.ok(engine.baseline.ready);
      recorder.startRound(engine.baseline.breathOnlyMode);
      engine.startRound();
    }
    if (tick % 2 === 0) {
      const { phase, phaseElapsed: t } = engine;
      const lost = phase === P.SNIFF_1_WARN && lostTicks < 60;
      if (lost) lostTicks += 2;
      source.setChestMissing(lost);
      source.setKeyState('Space', engine.isHoldPhase() && !(outcome === 'breath' && t > 3));
      source.setKeyState('KeyS', outcome === 'smile' && phase === P.SNIFF_1);
      source.setKeyState('KeyT', phase === P.SNIFF_1 && t > 1 && t < 2);
      source.setKeyState('KeyB', outcome === 'blink' && phase === P.STARE_1 &&
        ((t > 1 && t < 1.2) || (t > 2 && t < 2.2)));
      if (outcome === 'pulse' && phase === P.CHEST_LISTEN_WARN) source.setTargetPulse(105);
      message = source.step(1 / 30, tick * 1000 / 60);
      if (breathOnly) {
        message.pulse.bpm = null;
        message.pulseJudgingReady = false;
      }
      message.source = 'sdk';
      message.cameraActive = true;
      message.validation.rawSdkHint = 'sensitive';
      message.diagnostics.landmarks = ['sensitive'];
      message.image = 'sensitive';
    }
    recorder.capture(message);
    engine.step(1 / 60, message);
  }
  assert.equal(engine.phase, P.RESULT);
  assert.ok(engine.weakSignalPauseCount > 0);
  assert.equal(recorder.data.samples.length, Math.ceil(recorder.data.ticks / 2));
  const text = JSON.stringify(recorder.data);
  assert.ok(!text.includes('sensitive'));
  return { data: JSON.parse(text), engine };
}

for (const [outcome, cause] of Object.entries({
  win: '', breath: 'breathed on the bear.', smile: 'smiled at the bear.',
  pulse: 'heart gave you away.', blink: 'blinked twice at the eagle.',
})) {
  test('private signal replay matches live judgement and timing for ' + outcome, () => {
    const { data, engine } = record(outcome);
    const replay = replaySession(data);
    assert.equal(engine.causeOfLife, cause);
    assert.equal(engine.outcome, outcome === 'win' ? 'passed' : 'failed');
    for (const field of ['outcome', 'causeOfLife', 'holdsSurvived', 'staresSurvived', 'roundElapsed', 'weakSignalPauseCount'])
      assert.equal(replay[field], engine[field]);
    assert.deepEqual(replay.drainEvents(), engine.drainEvents());
  });
}

test('private replay preserves the 45-second pulse timeout and breath-only choice', () => {
  const { data, engine } = record('win', true);
  const replay = replaySession(data);
  assert.equal(replay.baseline.pulseBpm, null);
  assert.equal(replay.baseline.breathOnlyMode, true);
  assert.equal(replay.outcome, 'passed');
  assert.deepEqual(replay.drainEvents(), engine.drainEvents());
});

test('session file allowlist strips extra fields and rejects reordered or truncated ticks', () => {
  const { data } = record('smile');
  data.samples[0].validation.hint = 'sensitive';
  data.samples[1].face.landmarks = ['sensitive'];
  data.samples[2].pulse.bpm = 'sensitive';
  data.samples[3].breath.traceValue = 0.375;
  data.samples[4].breath.traceValue = -87;
  data.samples[5].pulse.traceValue = 0.5;
  data.session = 'sensitive';
  const cleaned = cleanSession(data);
  assert.ok(!JSON.stringify(cleaned).includes('sensitive'));
  assert.equal(cleaned.samples[3].breath.traceValue, 0.375);
  assert.equal(cleaned.samples[4].breath.traceValue, -1);
  assert.ok(!('traceValue' in cleaned.samples[5].pulse));
  assert.throws(() => replaySession({ ...data, ticks: data.ticks + 1 }));
  data.samples[4].tick = 0;
  assert.throws(() => cleanSession(data));
});
