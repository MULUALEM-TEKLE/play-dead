import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { BearPose } from '../src/scene/bear-pose.mjs';
import { REAL_BEAR_TIMING } from '../src/scene/bear-round-scene.mjs';
import { SoundEngine } from '../src/audio/sound-engine.mjs';
import { BearRoundEngine, ROUND_PHASES as P, isPulseReadingValid } from '../src/game/bear-round.mjs';
import { SimulatedSignalSource } from '../src/signal/simulated-source.mjs';

function rig() {
  const head = new THREE.Bone();
  const paw = new THREE.Bone();
  const clip = (name, height, step) => new THREE.AnimationClip(name, 1, [
    new THREE.VectorKeyframeTrack('Head.position', [0, 1], [0, 1, 0, 0, height, 0]),
    new THREE.QuaternionKeyframeTrack('Head.quaternion', [0, 1], [0, 0, 0, 1, 0, 0, 1, 0]),
    new THREE.VectorKeyframeTrack('Paw.position', [0, 1], [0, 0, 0, 0, 0, step]),
  ]);
  const sampler = new BearPose({
    boneMap: new Map([['Head', head], ['Paw', paw]]),
    profile: { sniffOverlayBones: ['Head'] },
    clips: { lean: clip('lean', 0.5, 0), ear: clip('ear', 0.25, 0), sniff: clip('sniff', 1.25, 4) },
  });
  return { sampler, head, paw };
}

test('held pose rewrites unchanged keys, excludes live layers from the next blend and pins the paw', () => {
  const { sampler, head, paw } = rig();
  sampler.play('lean', 0);
  for (let i = 0; i < 60; i++) {
    sampler.sample(1 + i);
    assert.equal(head.position.y, 0.5);
    assert.equal(head.quaternion.z, 1);
    sampler.layerSniff(0.5, 1);
    assert.equal(head.position.y, 0.625);
    assert.equal(paw.position.z, 0);
  }
  sampler.play('ear', 0.4);
  sampler.sample(1, 0);
  assert.equal(head.position.y, 0.5);
  sampler.sample(1, 0.2);
  assert.equal(head.position.y, 0.375);
  sampler.sample(1, 0.4);
  // Warning ends, so phaseElapsed returns to zero while the clip holds.
  sampler.sample(1, 0);
  assert.equal(head.position.y, 0.25);
  head.rotation.set(0, 0, 0);
  sampler.sample(7);
  assert.equal(head.position.y, 0.25);
  assert.equal(head.quaternion.z, 1);
});

test('the complete simulated round includes two short holds and the full exit', () => {
  const engine = new BearRoundEngine(REAL_BEAR_TIMING);
  const sim = new SimulatedSignalSource();
  sim.start();
  engine.beginStartCheck();
  const dt = 1 / 60;
  for (let i = 0; i < 210; i++) engine.step(dt, sim.step(dt));
  assert.ok(engine.baseline.ready);
  engine.startRound();
  let t = 0;
  for (; t < 90 && engine.phase !== P.RESULT; t += dt) {
    sim.setKeyState('Space', engine.isHoldPhase());
    const s = engine.step(dt, sim.step(dt));
    if (s.askedFor === 'prepare_hold_breath') assert.doesNotMatch(s.prompt.headline, /hold breath now/i);
  }
  assert.ok(t > 60 && t < 90);
  assert.equal(engine.outcome, 'passed');
  assert.equal(engine.holdsSurvived, 2);
  assert.ok(engine.maxObservedHoldSec <= 8);
  engine.retryRound();
  assert.equal(engine.phase, P.APPROACH);
  assert.equal(engine.roundElapsed, 0);
});

test('no beat, number or pulse judgement without a current reading, even with a baseline', () => {
  const sim = new SimulatedSignalSource();
  const engine = new BearRoundEngine();
  const sound = new SoundEngine();
  const played = [];
  sound.initialized = true;
  sound.playCue = cue => played.push(cue);
  engine.startRound({ pulseBpm: 52 });
  engine.jumpToPracticePart(2);
  sim.start();
  for (let i = 0; i < 62; i++) {
    const signal = sim.step(0.1);
    signal.pulseJudgingReady = false;
    const snap = engine.step(0.1, signal);
    assert.equal(isPulseReadingValid(snap), false);
    assert.equal(snap.prompt.headline, 'No pulse reading');
    assert.equal(snap.lastPulseDelta, null);
    sound.update(0.1, snap);
  }
  assert.equal(engine.phase, P.CHEST_LISTEN);
  assert.equal(engine.pulseViolationSec, 0);
  assert.deepEqual(played, []);
  for (let i = 0; i < 10; i++) sound.update(0.1, engine.step(0.1, sim.step(0.1)));
  assert.deepEqual(played, [{ type: 'heart' }]);
  sim.setNoPulse(true);
  assert.equal(isPulseReadingValid(engine.step(0.1, sim.step(0.1))), false);
});
