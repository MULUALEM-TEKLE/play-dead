// --render uses a complete private signal recording. The older tune-log
// analysis only re-judges individual inspection intervals.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { renderFilm } from './render-film.mjs';
import { SessionReplay, SESSION_HZ } from '../src/signal/session.mjs';
import { loadSession } from '../src/main/session-files.mjs';
import { REAL_BEAR_TIMING } from '../src/scene/bear-round-scene.mjs';
import { BearRoundEngine, ROUND_PHASES as P, getChannelReadiness, talkCalibration } from '../src/game/bear-round.mjs';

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

const cause = reason => /talk/i.test(reason) ? 'talk' : /breath/i.test(reason) ? 'breath'
  : /heart/i.test(reason) ? 'heart' : /smil/i.test(reason) ? 'smile' : undefined;

// Talk calibration from the log's start check and warm-up, with the same rule as the game.
export function talkFromWarmup(rows) {
  const c = { talkHits: 0, talkFrames: 0, calmHits: 0, calmFrames: 0 };
  for (const r of rows) {
    if (r.event !== 'sample' || !r.quality?.faceReady) continue;
    if (r.phase !== P.TUNE_WARMUP && r.phase !== P.START_CHECK) continue;
    if (r.askedFor === 'talk') { c.talkFrames++; if (r.face?.talk) c.talkHits++; }
    else if (r.askedFor === 'breathe_normally' || r.askedFor === 'hold_breath') {
      c.calmFrames++; if (r.face?.talk) c.calmHits++;
    }
  }
  return talkCalibration(c);
}

// Pauses are not verdicts: the replay goes on through them and stops only at
// a fail, pass or survived hold in the log.
export function replayJudgements(rows) {
  const engine = new BearRoundEngine();
  engine.beginStartCheck();
  const talkReliable = talkFromWarmup(rows).reliable;
  const results = [];
  let active, lastTime, packets, talkWarned = false;
  for (const row of rows) {
    if (!row.quality) continue;
    const signal = frame(row);
    if (row.event === 'sample' && (row.phase === P.START_CHECK ||
        (row.phase === P.TUNE_WARMUP && ['breathe_normally', 'still_for_pulse'].includes(row.askedFor)))) {
      engine.step(0.1, signal);
    }
    if (row.event === 'phase_change' && row.phase === P.APPROACH) talkWarned = false;
    if (row.event === 'phase_change' && [P.SNIFF_1, P.SNIFF_2, P.CHEST_LISTEN].includes(row.phase)) {
      if (active === row.phase) {
        // The hold restarted after a pause: restart the new engine's hold too.
        if (!engine.outcome) Object.assign(engine, { phase: active, phaseElapsed: 0, currentHoldWindowSec: 0 });
        lastTime = row.tMs;
        continue;
      }
      engine.startRound({ breathThreshold: row.breath.threshold, talkReliable });
      engine.talkWarned = talkWarned;
      engine.phase = active = row.phase;
      lastTime = row.tMs;
      packets = new Map();
    }
    if (!active || (row.phase !== active && !row.phase?.startsWith(active))) continue;
    const elapsed = (row.tMs - lastTime) / 1000;
    lastTime = row.tMs;
    if (row.phase === active && engine.phase === active && elapsed > 0) engine.step(elapsed, signal);
    talkWarned = engine.talkWarned;
    if (active === P.CHEST_LISTEN) {
      packets.set(row.diagnostics.groupCounts.cardioPulseRate,
        [row.quality.pulseReady, getChannelReadiness(signal).pulseReady]);
    }
    if (row.event !== 'judgement' || row.judgement.outcome === 'pause_weak') continue;
    const before = row.judgement.outcome;
    const after = engine.outcome === 'failed' ? 'fail' : engine.phase === active ? 'waiting'
      : active === P.CHEST_LISTEN ? 'pass' : 'hold_survived';
    const result = { phase: active, before, after };
    if (before === 'fail' && cause(row.judgement.reason)) result.beforeCause = cause(row.judgement.reason);
    if (after === 'fail') result.afterCause = cause(engine.causeOfLife);
    if (packets.size) {
      result.packets = packets.size;
      result.acceptedBefore = [...packets.values()].filter(([old]) => old).length;
      result.acceptedAfter = [...packets.values()].filter(([,now]) => now).length;
    }
    results.push(result);
    active = null;
  }
  return { talkReliable, changed: results.filter(r => r.before !== r.after).length, results };
}

// The owner recording is a full game trace. Unlike tune logs, it has every
// judged tick, including the baseline, lost-signal intervals and the eagle.
export function replaySession(data) {
  const engine = new BearRoundEngine({ ...REAL_BEAR_TIMING, hasVulture: true });
  const replay = new SessionReplay(data, engine);
  while (engine.phase !== P.RESULT) engine.step(1 / SESSION_HZ, replay.next());
  if (replay.tick !== data.ticks) throw new Error('Session length mismatch');
  return engine;
}

async function renderSession(name) {
  const session = await loadSession(name);
  replaySession(session.data);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await renderFilm('replay', '_/shots/' + stamp + '-session', session.name);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--render') {
    await renderSession(process.argv[3]).catch(() => {
      console.error('Cannot render. Check for a complete recording in _/private/.');
      process.exitCode = 1;
    });
  } else {
    try {
      const rows = readFileSync(process.argv[2], 'utf8').trim().split('\n').map(line => JSON.parse(line));
      console.log(JSON.stringify({...replayJudgements(rows),secondSniff:checkSecondSniff(rows)}, null, 2));
    } catch {
      console.error('Expected a tune log. Use --render for a private session.');
      process.exitCode = 1;
    }
  }
}
