import assert from 'node:assert/strict';
import test from 'node:test';
import { BearRoundEngine, ROUND_PHASES as P, isPulseReadingValid } from '../src/game/bear-round.mjs';
import { SimulatedSignalSource } from '../src/signal/simulated-source.mjs';
import { SmartSpectraSignalMapper } from '../src/signal/sdk-mapper.mjs';
import { HOLD_GRACE_SEC } from '../src/signal/signal-types.mjs';
import { checkSecondSniff, replayJudgements } from '../scripts/replay-round.mjs';
import { REAL_BEAR_TIMING } from '../src/scene/bear-round-scene.mjs';
import { buildTrail, makeGroundSampler } from '../src/scene/valley-trail.mjs';

function input() {
  const sim = new SimulatedSignalSource();
  sim.start();
  for (let i=0; i<40; i++) sim.step(0.1);
  return sim.step(0.1);
}

test('both holds discard the full lag and activity window, including a partial frame', () => {
  for (const phase of [P.SNIFF_1,P.SNIFF_2]) {
    const engine = new BearRoundEngine();
    const s = input();
    engine.startRound({ pulseBpm:71 });
    engine.phase = phase;
    Object.assign(s.breath,{ activity:1, exhaling:true });
    for (let t=0; t<9; t++) engine.step(0.25,s);
    assert.ok(Math.abs(engine.breathViolationSec-(2.25-HOLD_GRACE_SEC)) < 1e-6);
    assert.equal(engine.outcome,null);
    Object.assign(s.breath,{ activity:0, exhaling:false });
    engine.step(0.2,s);
    assert.equal(engine.breathViolationSec,0);
    s.breath.activity = 1;
    engine.step(0.2,s);
    engine.step(0.2,s);
    assert.equal(engine.phase,P.FAIL_OFFENDED);
  }
});

test('pulse gate uses stable, unrounded confidence and only new calm packets in the median', () => {
  const mapper = new SmartSpectraSignalMapper();
  mapper.setCameraActive(true,0);
  mapper.onValidationStatus(0,'OK',0);
  const engine = new BearRoundEngine();
  engine.beginStartCheck();
  for (const [value,confidence,stable,accept] of [[84,59.9,true,false],[90,93,false,false],
    [63,60,true,true],[77,86,true,true],[71,96,true,true]]) {
    mapper.onMetrics({cardio:{pulseRate:[{value,confidence,stable}]}},1000);
    const signal = mapper.getFrame(1000);
    assert.equal(signal.pulseJudgingReady,accept);
    if (!accept) assert.equal(signal.pulse.bpm,null);
    for (let n=0; n<(value===77 ? 150:5); n++) engine.step(0.008,signal);
  }
  assert.equal(engine.baseline.pulseBpm,71);
  assert.deepEqual(engine.baseline.pulseSamples,[63,77,71]);
  assert.equal(mapper.getFrame(3100).pulseJudgingReady,false);
});

test('hold the last good number as reading, suspend interest, pause at five seconds, resume on fresh evidence', () => {
  const e = new BearRoundEngine();
  e.startRound({pulseBpm:71});
  e.phase = P.CHEST_LISTEN;
  const s = input();
  const good = e.step(0.1,s);
  const previous = good.displayPulse;
  Object.assign(s.pulse,{bpm:115, stable:false,quality:32});
  for (let n=0;n<49;n++) {
    const snap = e.step(0.1,s);
    assert.equal(snap.pausedWeakSignal,false);
    assert.equal(snap.bearInterest,good.bearInterest);
    assert.equal(snap.reading,true);
    assert.equal(snap.displayPulse,previous);
    assert.equal(isPulseReadingValid(snap),false);
  }
  assert.equal(e.step(0.1,s).pausedWeakSignal,true);
  const next = input();
  next.diagnostics.groupCounts.cardioPulseRate++;
  assert.equal(e.step(0.1,next).pausedWeakSignal,false);
  assert.ok(e.bearInterest < good.bearInterest);
  assert.equal(e.outcome,null);
});

test('same tune record shape, early failure has insufficient evidence on replay', () => {
  const row = {
    phase:'sniff_1', askedFor:'hold_breath', face:{talk:false,smile:false},
    breath:{threshold:0.36,activity:0.72,exhaling:true}, pulse:{rawConfidence:91,rawValue:71,rawStable:true},
    diagnostics:{groupCounts:{cardioPulseRate:3}}, quality:{faceReady:true,breathReady:true,validationCode:'OK'},
  };
  const rows = Array.from({length:7},(_,i)=>({...row,tMs:100*i,event:i===0?'phase_change':'sample'}));
  rows.push({...row,tMs:645,event:'judgement',judgement:{outcome:'fail'}});
  assert.deepEqual(replayJudgements(rows),{changed:1,results:[{phase:'sniff_1',before:'fail',after:'waiting'}]});
});

test('blink packets preserve a complete short blink, ignore an unstable detection and avoid double counts', () => {
  const mapper = new SmartSpectraSignalMapper();
  mapper.setCameraActive(true,0);
  mapper.onValidationStatus(0,'OK',0);
  const blinking = [false,true,true,false,true,false].map((detected,i)=>({detected,stable:i!==4}));
  mapper.onMetrics({face:{blinking}},500);
  assert.equal(mapper.getFrame(520).face.blink.count,1);
  assert.equal(mapper.getFrame(1040).face.blink.quality,0);
});

test('one continuous blink is forgiven per stare and poor quality never costs a blink', () => {
  const e = new BearRoundEngine();
  e.startRound();
  e.phase = P.LAND;
  const s = input();
  const step = (closed, quality=94) => {
    Object.assign(s.face.blink,{detected:closed,quality});
    return e.step(0.1,s);
  };
  e.phaseElapsed = 12.95;
  step(true);
  assert.equal(step(true).blinks,0);
  step(false);
  assert.equal(step(true,12).pausedWeakSignal,true);
  assert.equal(step(true).blinks,0);
  step(false);
  assert.match(step(true).prompt.subline,/third eyelid/);
  assert.equal(step(true).blinks,1);
  step(false);
  while (e.phase===P.STARE_1) step(false);
  assert.equal(e.phase,P.BLINK_BREAK);
  for (let i=0;i<100;i++) step(i%2===0);
  assert.equal(e.phase,P.STARE_2);
  assert.equal(step(true).blinks,1);
  step(false);
  assert.equal(step(true).phase,P.FLUSTERED);
  assert.match(e.causeOfLife,/blinked twice/);
  for (let i=0;i<40;i++) step(false);
  assert.equal(e.phase,P.RESULT);
  assert.equal(e.outcome,'failed');
  e.retryRound();
  assert.equal(e.blinks,0);
  assert.equal(e.visiting,false);
});

test('full two-minute route has 4 and 6 second stares, with a blink break on both sides', () => {
  const e = new BearRoundEngine({...REAL_BEAR_TIMING,hasVulture:true});
  const sim = new SimulatedSignalSource();
  sim.start();
  e.beginStartCheck();
  for (let i=0;i<40;i++) e.step(0.1,sim.step(0.1));
  e.startRound();
  const phases = new Map();
  for (let i=0;i<1800 && e.phase!==P.RESULT;i++) {
    phases.set(e.phase,(phases.get(e.phase)??0)+1);
    sim.setKeyState('Space',e.isHoldPhase());
    const snap = e.step(0.1,sim.step(0.1));
    if ([P.LAND,P.BLINK_BREAK,P.FLY].includes(snap.phase)) assert.match(snap.prompt.headline,/blink now/i);
  }
  assert.equal(e.outcome,'passed');
  assert.equal(e.staresSurvived,2);
  assert.equal(phases.get(P.STARE_1),40);
  assert.equal(phases.get(P.STARE_2),60);
  assert.deepEqual([...phases.keys()].slice(-6),[P.REST,P.LAND,P.STARE_1,P.BLINK_BREAK,P.STARE_2,P.FLY]);
  const seconds = [...phases.values()].reduce((a,b)=>a+b)/10;
  assert.ok(seconds>=120 && seconds<=180);
  e.beginStartCheck();
  assert.equal(e.outcome,null);
  assert.equal(e.visiting,false);
  assert.equal(e.roundElapsed,0);
  assert.equal(e.staresSurvived,0);
});

test('an unchanged pulse packet cannot keep the chest check running', () => {
  const e = new BearRoundEngine();
  e.startRound({pulseBpm:71});
  e.phase = P.CHEST_LISTEN;
  const s = input();
  for (let i=0;i<33;i++) e.step(0.1,s);
  const interest = e.bearInterest;
  for (let i=0;i<25;i++) e.step(0.1,s);
  assert.equal(e.bearInterest,interest);
  assert.equal(e.pausedWeakSignal,true);
  assert.equal(e.pulseViolationSec,0);
  assert.equal(e.reading,true);
});

test('a late trace rise and a decaying old window give different replay evidence', () => {
  const record = (tMs,rawTrace,activity) => ({tMs,phase:P.SNIFF_2,
    event:tMs ? 'sample' : 'phase_change',breath:{rawTrace, activity, threshold:0.35, exhaling:false}});
  const first = [record(0,0,0),record(100,0,0.12),record(200,0.1,0.23),record(300,0.26,0.51)];
  const tail = [record(0,0,0),record(100,0.2,0.49),record(200,0.21,0.32),record(300,0.18,0.24)];
  assert.deepEqual(checkSecondSniff(first),{firstAboveSec:0.3,risingAcrossThreshold:true,exhaleDetected:false});
  assert.equal(checkSecondSniff(tail).risingAcrossThreshold,false);
});

test('a cached or low quality SDK blink cannot spill into the next stare', () => {
  const e = new BearRoundEngine();
  e.startRound();
  e.phase = P.LAND;
  e.phaseElapsed = 12.99;
  const s = input();
  const step = (count,quality) => {
    Object.assign(s.face.blink,{count,quality});
    return e.step(.1,s);
  };
  step(33,90);
  assert.equal(step(33,90).blinks,0);
  assert.equal(step(34,12).pausedWeakSignal,true);
  assert.equal(step(34,93).blinks,0);
  assert.equal(step(35,93).blinks,1);
  assert.equal(step(35,93).blinks,1);
  assert.equal(step(36,93).phase,P.FLUSTERED);
});

test('ground heights use triangle interpolation and both kinds of prints clear on retry', () => {
  const height = makeGroundSampler([0,2],[0,2],[0,0,0,2,2,0,0,2,2,2,8,2]);
  assert.equal(height(0.5,0.5),1);
  assert.equal(height(1.5,1.5),5);
  const trail = buildTrail((x,z)=>z+x);
  trail.stamp(0,0,0);
  trail.stamp(0.2,0,0,true);
  assert.equal(trail.count,2);
  const map = trail.uniforms.uTrail.value.image.data;
  assert.ok(map.some(v=>v<128));
  assert.ok(map.some(v=>v>128));
  trail.reset();
  assert.ok(map.every(v=>v===128));
  trail.dispose();
});
