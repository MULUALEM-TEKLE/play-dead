// Replay only recorded inspection intervals. Later samples already show
// the player's response to the old verdict and cannot complete a new trial.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { BearRoundEngine, ROUND_PHASES as P, getChannelReadiness } from '../src/game/bear-round.mjs';

function frame(row) {
  const { face, breath, pulse, quality, diagnostics } = row;
  return {
    diagnostics, breath, pulse: {
      ...pulse, bpm: pulse.rawValue != null ? Math.round(pulse.rawValue) : pulse.bpm,
      quality: pulse.rawConfidence ?? pulse.quality, stable: pulse.rawStable ?? pulse.stable,
    },
    validation: { ok: quality.validationCode === 'OK', stillnessOk: quality.validationCode === 'OK' },
    faceJudgingReady: quality.faceReady, breathJudgingReady: quality.breathReady,
    face: {
      smile: { detected: face.smile, quality: face.smileQuality },
      talk: { detected: face.talk, quality: face.talkQuality },
    },
  };
}

// Report timing and direction only. A rise can be an inhale or motion.
// Neither can be proved from a chest trace alone.
export function checkSecondSniff(rows) {
  const start = rows.find(row=>row.phase === P.SNIFF_2 && row.event === 'phase_change');
  if (!start) return null;
  const samples = [];
  for (const row of rows.slice(rows.indexOf(start)+1)) {
    if (row.event === 'judgement' || row.phase !== P.SNIFF_2) break;
    if (row.event === 'sample') samples.push(row);
  }
  const first = samples.find(r=>r.breath.activity >= r.breath.threshold);
  if (!first) return null;
  const recent = samples.filter(r=>r.tMs>=first.tMs-350 && Number.isFinite(r.breath.rawTrace));
  return {
    firstAboveSec: (first.tMs-start.tMs)/1000,
    risingAcrossThreshold: recent.length >= 3 &&
      recent.slice(1).every((r,i)=>r.breath.rawTrace > recent[i].breath.rawTrace),
    exhaleDetected: samples.some(r=>r.breath.exhaling),
  };
}

export function replayJudgements(rows) {
  const engine = new BearRoundEngine();
  engine.beginStartCheck();
  const results = [];
  let active, lastTime, packets;
  for (const row of rows) {
    if (!row.quality) continue;
    const signal = frame(row);
    if (row.event === 'sample' && (row.phase === P.START_CHECK ||
        (row.phase === P.TUNE_WARMUP && ['breathe_normally', 'still_for_pulse'].includes(row.askedFor)))) {
      engine.step(0.1, signal);
    }
    if (row.event === 'phase_change' && [P.SNIFF_1, P.SNIFF_2, P.CHEST_LISTEN].includes(row.phase)) {
      engine.startRound({ breathThreshold: row.breath.threshold });
      engine.phase = active = row.phase;
      lastTime = row.tMs;
      packets = new Map();
    }
    if (!active || row.phase !== active) continue;
    const elapsed = (row.tMs - lastTime) / 1000;
    lastTime = row.tMs;
    if (engine.phase === active && elapsed > 0) engine.step(elapsed, signal);
    if (active === P.CHEST_LISTEN) {
      packets.set(row.diagnostics.groupCounts.cardioPulseRate,
        [row.quality.pulseReady, getChannelReadiness(signal).pulseReady]);
    }
    if (row.event !== 'judgement') continue;
    const before = row.judgement.outcome;
    const after = engine.outcome === 'failed' ? 'fail' : engine.phase === active ? 'waiting'
      : active === P.CHEST_LISTEN ? 'pass' : 'hold_survived';
    const result = { phase: active, before, after };
    if (packets.size) {
      result.packets = packets.size;
      result.acceptedBefore = [...packets.values()].filter(([old]) => old).length;
      result.acceptedAfter = [...packets.values()].filter(([,now]) => now).length;
    }
    results.push(result);
    active = null;
  }
  return { changed: results.filter(r => r.before !== r.after).length, results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line));
  console.log(JSON.stringify({...replayJudgements(rows),secondSniff:checkSecondSniff(rows)}, null, 2));
}
