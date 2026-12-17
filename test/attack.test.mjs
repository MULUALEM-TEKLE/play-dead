import assert from 'node:assert/strict';
import test from 'node:test';
import { BearRoundEngine, ROUND_PHASES as P } from '../src/game/bear-round.mjs';
import { AttackDirector, ATTACK_SEC } from '../src/game/attack.mjs';
import { SimulatedSignalSource } from '../src/signal/simulated-source.mjs';
import { HOLD_GRACE_SEC } from '../src/signal/signal-types.mjs';

function signal() {
  const sim = new SimulatedSignalSource();
  sim.start();
  for (let i=0; i<40; i++) sim.step(0.1);
  return sim.step(0.1);
}

function play(engine, director, s, seconds) {
  const cues = [];
  for (let i=0; i<seconds*60; i++) cues.push(...director.update(1/60, engine.step(1/60, s)));
  return cues;
}

test('each caught verdict plays the attack once, then the card; Retry clears it', () => {
  for (const kind of ['bear','eagle']) {
    const engine = new BearRoundEngine({ hasVulture:true });
    const director = new AttackDirector();
    const s = signal();
    engine.startRound({ pulseBpm:71 });
    if (kind === 'bear') {
      engine.phase = P.SNIFF_1;
      engine.phaseElapsed = HOLD_GRACE_SEC;
      Object.assign(s.breath,{ activity:1 });
    } else {
      engine.phase = P.STARE_2;
      engine.blinks = 1;
      engine.phaseElapsed = 1;
      s.face.blink = { detected:true, quality:95, stable:true };
    }
    let cues = [];
    for (let i=0; i<60 && !director.active; i++) cues.push(...director.update(1/60, engine.step(1/60, s)));
    assert.equal(director.kind, kind);
    assert.equal(director.cardReady, false);
    assert.equal(cues.filter(c=>c.type===(kind==='bear'?'roar':'peck')).length, 1);
    assert.notEqual(engine.phase, P.RESULT);
    cues = play(engine, director, s, ATTACK_SEC + 1);
    assert.equal(engine.phase, P.RESULT);
    assert.equal(director.cardReady, true);
    assert.equal(director.plays, 1);
    assert.equal(cues.filter(c=>c.type==='roar'||c.type==='peck').length, 0);
    assert.ok(cues.some(c=>c.type==='heart'));
    engine.retryRound();
    director.reset();
    assert.equal(director.active, false);
    director.update(1/60, engine.step(1/60, signal()));
    assert.equal(director.active, false);
  }
});

test('with the bear clip, the claw marks wait for the paw to cross the lens', () => {
  const director = new AttackDirector();
  const snap = { phase: P.FAIL_OFFENDED, displayPulse: 80 };
  const swipe = { hit: false };
  let cues = director.update(1/60, snap, swipe);
  assert.equal(director.kind, 'bear');
  for (let i = 0; i < 50; i++) cues.push(...director.update(1/60, snap, swipe));
  assert.equal(director.hitAt, null);
  assert.equal(cues.filter(c => c.type === 'claw').length, 0);
  const hit = { hit: true, from: [0.2, 0.5], at: [0.52, 0.45] };
  cues = director.update(1/60, snap, hit);
  cues.push(...director.update(1/60, snap, { hit: false }));
  assert.ok(Math.abs(director.hitAt - 51/60) < 1e-9);
  assert.equal(director.swipe, hit);
  assert.equal(cues.filter(c => c.type === 'claw').length, 1);
});
