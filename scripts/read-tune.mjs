#!/usr/bin/env node
/**
 * Read a Play Dead tune JSONL log (`_/tune/<run>.jsonl`) and print a short
 * tuning summary:
 *   - How well breath holds and normal breathing separate
 *   - Reading delay (breathe->hold lag, hold->breathe lag, pulse warm-up lag)
 *   - Time spent with a weak signal
 *   - Smile and talk warm-up readings (when present)
 *   - Every judgement and any flagged wrong judgements
 *
 * Usage:
 *   node scripts/read-tune.mjs _/tune/tune-YYYYMMDD-HHMMSS-simulated.jsonl
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function quantile(sorted, q) {
  if (!sorted.length) return null;
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function summarizeNumbers(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  return {
    count: sorted.length,
    mean: round(mean, 3),
    median: round(quantile(sorted, 0.5), 3),
    p10: round(quantile(sorted, 0.1), 3),
    p90: round(quantile(sorted, 0.9), 3),
  };
}

function stdDev(nums) {
  if (nums.length < 2) return null;
  const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
  const variance = nums.reduce((a, b) => a + (b - mean) * (b - mean), 0) / nums.length;
  return round(Math.sqrt(variance), 4);
}

function round(v, d = 2) {
  if (v === null || !Number.isFinite(v)) return null;
  const p = Math.pow(10, d);
  return Math.round(v * p) / p;
}

export function analyzeTuneRecords(records) {
  const valid = records.filter((r) => r && typeof r === 'object' && Number.isFinite(r.tMs));
  if (valid.length === 0) {
    return { empty: true };
  }

  valid.sort((a, b) => a.tMs - b.tMs);
  const firstT = valid[0].tMs;
  const lastT = valid[valid.length - 1].tMs;
  const durationSec = Math.max(0, (lastT - firstT) / 1000);
  const source = valid[0].source || 'unknown';

  const samples = valid.filter((r) => r.event === 'sample');
  const judgements = valid.filter((r) => r.judgement && typeof r.judgement === 'object');

  // Group breath samples by askedFor (skip first 1.0 s of each block to measure settled separation).
  const breatheActs = [];
  const holdActs = [];
  const breatheTraces = [];
  const holdTraces = [];
  const smileDuringSmile = [];
  const smileDuringCalm = [];
  let talkHitsDuringTalk = 0;
  let talkTotalDuringTalk = 0;
  let talkHitsDuringCalm = 0;
  let talkTotalDuringCalm = 0;

  let blockAsked = null;
  let blockStartMs = firstT;

  let weakMs = 0;
  const weakCodeCounts = {};
  let firstPulseMs = null;
  let firstStablePulseMs = null;

  for (let i = 0; i < samples.length; i++) {
    const r = samples[i];
    const prev = i > 0 ? samples[i - 1] : null;
    const dtMs = prev ? Math.min(Math.max(r.tMs - prev.tMs, 0), 500) : 0;

    if (r.askedFor !== blockAsked) {
      blockAsked = r.askedFor;
      blockStartMs = r.tMs;
    }

    const ready = Boolean(r.quality?.judgingReady);
    if (!ready) {
      weakMs += dtMs;
      const code = r.quality?.validationCode || 'SIGNAL_WEAK';
      weakCodeCounts[code] = (weakCodeCounts[code] || 0) + 1;
    }

    if (firstPulseMs === null && r.pulse?.bpm != null) {
      firstPulseMs = r.tMs - firstT;
    }
    if (firstStablePulseMs === null && r.pulse?.bpm != null && r.pulse?.stable) {
      firstStablePulseMs = r.tMs - firstT;
    }

    const settled = r.tMs - blockStartMs >= 1000;
    const act = r.breath?.activity;
    const trace = r.breath?.rawTrace;

    if (ready && settled && Number.isFinite(act)) {
      if (r.askedFor === 'breathe_normally' || r.askedFor === 'breathe_now') {
        breatheActs.push(act);
        if (Number.isFinite(trace)) breatheTraces.push(trace);
      } else if (r.askedFor === 'hold_breath') {
        holdActs.push(act);
        if (Number.isFinite(trace)) holdTraces.push(trace);
      }
    }

    if (ready) {
      if (r.askedFor === 'smile' && Number.isFinite(r.face?.smileScore)) {
        smileDuringSmile.push(r.face.smileScore);
      } else if (
        (r.askedFor === 'breathe_normally' || r.askedFor === 'hold_breath') &&
        Number.isFinite(r.face?.smileScore)
      ) {
        smileDuringCalm.push(r.face.smileScore);
      }

      if (r.askedFor === 'talk') {
        talkTotalDuringTalk += 1;
        if (r.face?.talk) talkHitsDuringTalk += 1;
      } else if (r.askedFor === 'breathe_normally' || r.askedFor === 'hold_breath') {
        talkTotalDuringCalm += 1;
        if (r.face?.talk) talkHitsDuringCalm += 1;
      }
    }
  }

  const breatheStats = summarizeNumbers(breatheActs);
  const holdStats = summarizeNumbers(holdActs);

  let separationGap = null;
  let separationRatio = null;
  let overlapPct = null;
  let recommendedThreshold = null;
  let separationVerdict = 'INSUFFICIENT DATA';

  if (breatheStats && holdStats) {
    separationGap = round(breatheStats.median - holdStats.median, 3);
    separationRatio = round(breatheStats.median / Math.max(holdStats.median, 0.01), 2);
    recommendedThreshold = round(
      Math.max(0.16, Math.min(0.72, holdStats.median + (breatheStats.median - holdStats.median) * 0.48)),
      3,
    );

    const holdAbove = holdActs.filter((v) => v >= recommendedThreshold).length;
    const breatheBelow = breatheActs.filter((v) => v < recommendedThreshold).length;
    overlapPct = round(((holdAbove + breatheBelow) / (holdActs.length + breatheActs.length)) * 100, 1);

    if (separationGap >= 0.25 && overlapPct <= 10) separationVerdict = 'CLEAR';
    else if (separationGap >= 0.12 && overlapPct <= 25) separationVerdict = 'MODERATE';
    else separationVerdict = 'POOR';
  }

  // Measure reading delay on breathe->hold and hold->breathe transitions.
  const midThreshold = recommendedThreshold ?? 0.35;
  const toHoldDelaysSec = [];
  const toBreatheDelaysSec = [];

  for (let i = 1; i < samples.length; i++) {
    const prev = samples[i - 1];
    const cur = samples[i];
    const prevIsBreathe = prev.askedFor === 'breathe_normally' || prev.askedFor === 'breathe_now' || prev.askedFor === 'prepare_hold_breath';
    const curIsHold = cur.askedFor === 'hold_breath';
    const prevIsHold = prev.askedFor === 'hold_breath';
    const curIsBreathe = cur.askedFor === 'breathe_normally' || cur.askedFor === 'breathe_now';

    if (prevIsBreathe && curIsHold) {
      for (let j = i; j < samples.length; j++) {
        if (samples[j].askedFor !== 'hold_breath') break;
        if ((samples[j].breath?.activity ?? 1) < midThreshold) {
          toHoldDelaysSec.push((samples[j].tMs - cur.tMs) / 1000);
          break;
        }
      }
    }

    if (prevIsHold && curIsBreathe) {
      for (let j = i; j < samples.length; j++) {
        if (samples[j].askedFor !== cur.askedFor) break;
        if ((samples[j].breath?.activity ?? 0) >= midThreshold || samples[j].breath?.exhaling) {
          toBreatheDelaysSec.push((samples[j].tMs - cur.tMs) / 1000);
          break;
        }
      }
    }
  }

  // Audit judgements for suspected wrong judgements.
  const wrongJudgements = [];
  for (const r of judgements) {
    const j = r.judgement;
    if (j.outcome === 'fail') {
      if (!r.quality?.judgingReady) {
        wrongJudgements.push({
          tSec: round((r.tMs - firstT) / 1000, 1),
          phase: r.phase,
          reason: `Fail fired while signal was weak (${r.quality?.validationCode}): ${j.reason}`,
        });
      }
      if (/breathed on the bear/i.test(j.reason || '')) {
        if (r.askedFor !== 'hold_breath') {
          wrongJudgements.push({
            tSec: round((r.tMs - firstT) / 1000, 1),
            phase: r.phase,
            reason: `Breath fail fired when askedFor was "${r.askedFor}" instead of hold_breath.`,
          });
        } else if (
          j.metricValue != null &&
          j.threshold != null &&
          j.metricValue < j.threshold &&
          !r.breath?.exhaling
        ) {
          wrongJudgements.push({
            tSec: round((r.tMs - firstT) / 1000, 1),
            phase: r.phase,
            reason: `Breath fail fired with activity ${j.metricValue} below threshold ${j.threshold} and exhaling=false.`,
          });
        }
      }
    }
  }

  // Also check if a real hold had sustained high breath (>1.2 s) without any fail or weak pause.
  let highHoldStreakMs = 0;
  let flaggedMissedHold = false;
  for (let i = 1; i < samples.length; i++) {
    const r = samples[i];
    const dtMs = Math.min(Math.max(r.tMs - samples[i - 1].tMs, 0), 500);
    const inSniff = r.phase === 'sniff_1' || r.phase === 'sniff_2';
    const thresh = r.breath?.threshold ?? midThreshold;
    if (inSniff && r.quality?.judgingReady && ((r.breath?.activity ?? 0) >= thresh || r.breath?.exhaling)) {
      highHoldStreakMs += dtMs;
      if (highHoldStreakMs >= 1200 && !flaggedMissedHold) {
        const hadFailNearby = judgements.some(
          (ev) => ev.judgement.outcome === 'fail' && Math.abs(ev.tMs - r.tMs) <= 1500,
        );
        if (!hadFailNearby) {
          wrongJudgements.push({
            tSec: round((r.tMs - firstT) / 1000, 1),
            phase: r.phase,
            reason: `Sustained breathing (>=1.2 s) during ${r.phase} did not trigger a fail.`,
          });
          flaggedMissedHold = true;
        }
      }
    } else {
      highHoldStreakMs = 0;
      flaggedMissedHold = false;
    }
  }

  return {
    empty: false,
    source,
    durationSec: round(durationSec, 1),
    totalRecords: valid.length,
    sampleCount: samples.length,
    breatheStats,
    holdStats,
    breatheTraceStd: stdDev(breatheTraces),
    holdTraceStd: stdDev(holdTraces),
    separationGap,
    separationRatio,
    overlapPct,
    separationVerdict,
    recommendedThreshold,
    delay: {
      toHoldSec: summarizeNumbers(toHoldDelaysSec),
      toBreatheSec: summarizeNumbers(toBreatheDelaysSec),
      firstPulseSec: firstPulseMs !== null ? round(firstPulseMs / 1000, 1) : null,
      firstStablePulseSec: firstStablePulseMs !== null ? round(firstStablePulseMs / 1000, 1) : null,
    },
    weakSignal: {
      seconds: round(weakMs / 1000, 1),
      percent: durationSec > 0 ? round((weakMs / 1000 / durationSec) * 100, 1) : 0,
      codes: weakCodeCounts,
    },
    face: {
      smileDuringSmile: summarizeNumbers(smileDuringSmile),
      smileDuringCalm: summarizeNumbers(smileDuringCalm),
      talkHitRateDuringTalk:
        talkTotalDuringTalk > 0 ? round((talkHitsDuringTalk / talkTotalDuringTalk) * 100, 1) : null,
      talkFalseRateDuringCalm:
        talkTotalDuringCalm > 0 ? round((talkHitsDuringCalm / talkTotalDuringCalm) * 100, 1) : null,
    },
    judgements: judgements.map((r) => ({
      tSec: round((r.tMs - firstT) / 1000, 1),
      phase: r.phase,
      askedFor: r.askedFor,
      outcome: r.judgement.outcome,
      reason: r.judgement.reason,
      metricValue: r.judgement.metricValue,
      threshold: r.judgement.threshold,
    })),
    wrongJudgements,
  };
}

export function formatTuneReport(summary, fileLabel = '') {
  if (summary.empty) {
    return `Play Dead tune summary (${fileLabel}): no valid records found.`;
  }

  const lines = [];
  lines.push(`Play Dead — Tune Summary`);
  if (fileLabel) lines.push(`File: ${fileLabel}`);
  lines.push(
    `Source: ${summary.source} | Duration: ${summary.durationSec} s | Samples: ${summary.sampleCount}`,
  );
  lines.push('');

  lines.push('1. Breath vs Hold Separation');
  if (summary.breatheStats && summary.holdStats) {
    lines.push(
      `   Breathe activity : median ${summary.breatheStats.median} (p10 ${summary.breatheStats.p10} .. p90 ${summary.breatheStats.p90}, n=${summary.breatheStats.count})`,
    );
    lines.push(
      `   Hold activity    : median ${summary.holdStats.median} (p10 ${summary.holdStats.p10} .. p90 ${summary.holdStats.p90}, n=${summary.holdStats.count})`,
    );
    if (summary.breatheTraceStd !== null && summary.holdTraceStd !== null) {
      lines.push(
        `   Raw trace std    : breathe ${summary.breatheTraceStd} vs hold ${summary.holdTraceStd}`,
      );
    }
    lines.push(
      `   Separation       : ${summary.separationVerdict} (gap ${summary.separationGap}, ratio ${summary.separationRatio}x, overlap ${summary.overlapPct}%)`,
    );
    lines.push(`   Suggested cutoff : ${summary.recommendedThreshold}`);
  } else {
    lines.push('   Not enough settled breathe and hold samples to compare.');
  }
  lines.push('');

  lines.push('2. Reading Delay');
  lines.push(
    `   Breathe -> Hold lag : ${summary.delay.toHoldSec ? `${summary.delay.toHoldSec.median} s median (n=${summary.delay.toHoldSec.count})` : 'n/a'}`,
  );
  lines.push(
    `   Hold -> Breathe lag : ${summary.delay.toBreatheSec ? `${summary.delay.toBreatheSec.median} s median (n=${summary.delay.toBreatheSec.count})` : 'n/a'}`,
  );
  lines.push(
    `   Pulse first reading : ${summary.delay.firstPulseSec !== null ? `${summary.delay.firstPulseSec} s` : 'none'} (stable at ${summary.delay.firstStablePulseSec !== null ? `${summary.delay.firstStablePulseSec} s` : 'none'})`,
  );
  lines.push('');

  lines.push('3. Weak Signal Time');
  const codeParts = Object.entries(summary.weakSignal.codes)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  lines.push(
    `   Weak time : ${summary.weakSignal.seconds} s (${summary.weakSignal.percent}% of run)${codeParts ? ` [${codeParts}]` : ''}`,
  );
  lines.push('');

  if (summary.face.smileDuringSmile || summary.face.talkHitRateDuringTalk !== null) {
    lines.push('4. Warm-Up Face Checks');
    if (summary.face.smileDuringSmile) {
      lines.push(
        `   Smile score : smile median ${summary.face.smileDuringSmile.median} vs calm median ${summary.face.smileDuringCalm?.median ?? 'n/a'}`,
      );
    }
    if (summary.face.talkHitRateDuringTalk !== null) {
      lines.push(
        `   Talk hits   : ${summary.face.talkHitRateDuringTalk}% during talk vs ${summary.face.talkFalseRateDuringCalm ?? 0}% during calm`,
      );
    }
    lines.push('');
  }

  lines.push('5. Judgements');
  if (summary.judgements.length === 0) {
    lines.push('   None recorded.');
  } else {
    for (const j of summary.judgements) {
      const extra =
        j.metricValue !== null || j.threshold !== null
          ? ` (value=${j.metricValue}, threshold=${j.threshold})`
          : '';
      lines.push(`   [${j.tSec}s] ${j.phase} (${j.outcome}): ${j.reason}${extra}`);
    }
  }
  lines.push('');

  lines.push('6. Flagged Wrong Judgements');
  if (summary.wrongJudgements.length === 0) {
    lines.push('   None detected.');
  } else {
    for (const w of summary.wrongJudgements) {
      lines.push(`   [${w.tSec}s] ${w.phase}: ${w.reason}`);
    }
  }

  return lines.join('\n');
}

export function readTuneFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const records = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      records.push(JSON.parse(trimmed));
    } catch {
      // Ignore partial line if run ended abruptly.
    }
  }
  return records;
}

const isCli =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCli) {
  const target = process.argv[2];
  if (!target) {
    console.error('Usage: node scripts/read-tune.mjs <path-to-tune.jsonl>');
    process.exit(1);
  }
  const abs = path.resolve(target);
  if (!fs.existsSync(abs)) {
    console.error(`File not found: ${abs}`);
    process.exit(1);
  }
  const records = readTuneFile(abs);
  const summary = analyzeTuneRecords(records);
  console.log(formatTuneReport(summary, abs));
}
