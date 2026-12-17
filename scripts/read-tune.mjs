#!/usr/bin/env node
/**
 * Read a Play Dead tune JSONL log (`_/tune/<run>.jsonl`) and print a short
 * tuning summary:
 *   - First-line WARNING whenever pulse never arrived in the run
 *   - Breath vs hold separation
 *   - Reading delay (breathe->hold lag, hold->breathe lag, pulse warm-up lag)
 *   - Weak-signal time (breath & face separately, plus validation stretches)
 *   - SDK & pulse diagnostics (metric group arrival rates, raw pulse conf/stable,
 *     FPS, frame size, status timeline, SDK errors)
 *   - Warm-up face & 30 s pulse-still checks
 *   - Every judgement and any flagged wrong judgements / run faults
 *
 * Usage:
 *   node scripts/read-tune.mjs _/tune/tune-YYYYMMDD-HHMMSS-camera.jsonl
 *   node scripts/read-tune.mjs --replay _/tune/tune-YYYYMMDD-HHMMSS-camera.jsonl
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SmartSpectraSignalMapper } from '../src/signal/sdk-mapper.mjs';
import { VALIDATION_CODE_TO_KEY } from '../src/signal/signal-types.mjs';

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
    min: round(sorted[0], 3),
    max: round(sorted[sorted.length - 1], 3),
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
  const sdkSessionStarts = valid.filter((r) => r.event === 'sdk_session_start');
  const sdkStatuses = valid.filter((r) => r.event === 'sdk_status');
  const sdkValidations = valid.filter((r) => r.event === 'sdk_validation');
  const sdkErrors = valid.filter((r) => r.event === 'sdk_error');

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

  // Pulse still warm-up step tracking
  const pulseStillBpms = [];
  let pulseStillSamples = 0;
  let pulseStillOkSamples = 0;

  let blockAsked = null;
  let blockStartMs = firstT;

  let weakMs = 0;
  let faceWeakMs = 0;
  const weakCodeCounts = {};
  const faceWeakCodeCounts = {};
  let firstPulseMs = null;
  let firstStablePulseMs = null;
  let validPulseCount = 0;
  let maxRawPulseConf = 0;
  let sawRawPulseValue = false;
  let sawRawPulseStable = false;
  let sawPulseTrace = false;

  // Validation streak tracking
  let curOkStartMs = null;
  let longestOkMs = 0;
  let curFaceOkStartMs = null;
  let longestFaceOkMs = 0;
  const statusTimeline = [];
  let curStatusSeg = null;

  // Diagnostics tracking
  const fpsValues = [];
  let frameWidth = null;
  let frameHeight = null;
  let maxFramesSent = 0;
  let maxFramesDropped = 0;
  let maxMetricsPackets = 0;
  let lastDiagErrorCode = null;
  let hasDiagnostics = false;
  const maxGroupCounts = {};

  for (let i = 0; i < samples.length; i++) {
    const r = samples[i];
    const prev = i > 0 ? samples[i - 1] : null;
    const dtMs = prev ? Math.min(Math.max(r.tMs - prev.tMs, 0), 500) : 0;

    if (r.askedFor !== blockAsked) {
      blockAsked = r.askedFor;
      blockStartMs = r.tMs;
    }

    const code = r.quality?.validationCode || 'SIGNAL_WEAK';
    const ready = Boolean(r.quality?.judgingReady);
    const breathReady =
      r.quality?.breathReady !== undefined ? Boolean(r.quality.breathReady) : ready;
    const faceReady =
      r.quality?.faceReady !== undefined
        ? Boolean(r.quality.faceReady)
        : Boolean(ready || code === 'CHEST_NOT_VISIBLE');

    if (!breathReady) {
      weakMs += dtMs;
      weakCodeCounts[code] = (weakCodeCounts[code] || 0) + 1;
    }
    if (!faceReady) {
      faceWeakMs += dtMs;
      faceWeakCodeCounts[code] = (faceWeakCodeCounts[code] || 0) + 1;
    }

    // Track uninterrupted OK and Face-OK stretches.
    if (code === 'OK') {
      if (curOkStartMs === null) curOkStartMs = r.tMs;
      longestOkMs = Math.max(longestOkMs, r.tMs - curOkStartMs);
    } else {
      curOkStartMs = null;
    }

    if (code === 'OK' || code === 'CHEST_NOT_VISIBLE') {
      if (curFaceOkStartMs === null) curFaceOkStartMs = r.tMs;
      longestFaceOkMs = Math.max(longestFaceOkMs, r.tMs - curFaceOkStartMs);
    } else {
      curFaceOkStartMs = null;
    }

    // Sample-based status timeline
    if (!curStatusSeg || curStatusSeg.code !== code) {
      if (curStatusSeg) statusTimeline.push(curStatusSeg);
      curStatusSeg = { code, startMs: r.tMs, endMs: r.tMs, samples: 1 };
    } else {
      curStatusSeg.endMs = r.tMs;
      curStatusSeg.samples += 1;
    }

    // Pulse tracking (processed + raw diagnostics)
    if (r.pulse?.bpm != null) {
      validPulseCount += 1;
      if (firstPulseMs === null) firstPulseMs = r.tMs - firstT;
      if (firstStablePulseMs === null && r.pulse?.stable) firstStablePulseMs = r.tMs - firstT;
    }
    if (r.pulse?.rawValue != null) sawRawPulseValue = true;
    if (Number.isFinite(r.pulse?.rawConfidence) && r.pulse.rawConfidence > maxRawPulseConf) {
      maxRawPulseConf = r.pulse.rawConfidence;
    }
    if (Number.isFinite(r.pulse?.quality) && r.pulse.quality > maxRawPulseConf) {
      maxRawPulseConf = r.pulse.quality;
    }
    if (r.pulse?.rawStable) sawRawPulseStable = true;
    if (r.pulse?.traceValue != null) sawPulseTrace = true;

    // 30 s still-for-pulse step tracking
    if (r.askedFor === 'still_for_pulse' || r.warmupStep === 'pulse_still') {
      pulseStillSamples += 1;
      if (code === 'OK') pulseStillOkSamples += 1;
      if (r.pulse?.bpm != null) pulseStillBpms.push(r.pulse.bpm);
    }

    // Diagnostics extraction
    const d = r.diagnostics;
    if (d && typeof d === 'object') {
      hasDiagnostics = true;
      if (Number.isFinite(d.measuredFps) && d.measuredFps > 0) fpsValues.push(d.measuredFps);
      if (Number.isFinite(d.frameWidth) && d.frameWidth > 0) frameWidth = d.frameWidth;
      if (Number.isFinite(d.frameHeight) && d.frameHeight > 0) frameHeight = d.frameHeight;
      if (Number.isFinite(d.framesSentThrough)) {
        maxFramesSent = Math.max(maxFramesSent, d.framesSentThrough);
      }
      if (Number.isFinite(d.framesDropped)) {
        maxFramesDropped = Math.max(maxFramesDropped, d.framesDropped);
      }
      if (Number.isFinite(d.metricsPackets)) {
        maxMetricsPackets = Math.max(maxMetricsPackets, d.metricsPackets);
      }
      if (d.lastErrorCode != null) lastDiagErrorCode = d.lastErrorCode;
      if (d.groupCounts && typeof d.groupCounts === 'object') {
        for (const [k, v] of Object.entries(d.groupCounts)) {
          if (Number.isFinite(v)) {
            maxGroupCounts[k] = Math.max(maxGroupCounts[k] || 0, v);
          }
        }
      }
    }

    const settled = r.tMs - blockStartMs >= 1000;
    const act = r.breath?.activity;
    const trace = r.breath?.rawTrace;

    if (breathReady && settled && Number.isFinite(act)) {
      if (r.askedFor === 'breathe_normally' || r.askedFor === 'breathe_now') {
        breatheActs.push(act);
        if (Number.isFinite(trace)) breatheTraces.push(trace);
      } else if (r.askedFor === 'hold_breath') {
        holdActs.push(act);
        if (Number.isFinite(trace)) holdTraces.push(trace);
      }
    }

    if (faceReady) {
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
  if (curStatusSeg) statusTimeline.push(curStatusSeg);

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
    const prevIsBreathe =
      prev.askedFor === 'breathe_normally' ||
      prev.askedFor === 'breathe_now' ||
      prev.askedFor === 'prepare_hold_breath';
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

  // Audit judgements for suspected wrong judgements & run faults.
  const wrongJudgements = [];
  const pulseMissing = firstPulseMs === null;
  const longestOkSec = round(longestOkMs / 1000, 1);
  const longestFaceOkSec = round(longestFaceOkMs / 1000, 1);

  if (pulseMissing && durationSec >= 15) {
    wrongJudgements.push({
      tSec: 0,
      phase: 'run',
      reason: `NO PULSE READING arrived in ${round(durationSec, 1)} s (0 valid pulse BPM samples, max raw confidence ${maxRawPulseConf}, longest clean OK stretch ${longestOkSec} s).`,
    });
  }

  for (const r of judgements) {
    const j = r.judgement;
    if (j.outcome === 'fail') {
      const code = r.quality?.validationCode || 'UNKNOWN';
      const faceReady =
        r.quality?.faceReady !== undefined
          ? Boolean(r.quality.faceReady)
          : Boolean(r.quality?.judgingReady || code === 'CHEST_NOT_VISIBLE');
      const isFaceFail = /smiled|talked/i.test(j.reason || '');
      const requiredReady = isFaceFail ? faceReady : Boolean(r.quality?.judgingReady);

      if (!requiredReady) {
        wrongJudgements.push({
          tSec: round((r.tMs - firstT) / 1000, 1),
          phase: r.phase,
          reason: `Fail fired while signal was weak (${code}): ${j.reason}`,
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
    const breathReady =
      r.quality?.breathReady !== undefined
        ? Boolean(r.quality.breathReady)
        : Boolean(r.quality?.judgingReady);
    if (inSniff && breathReady && ((r.breath?.activity ?? 0) >= thresh || r.breath?.exhaling)) {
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

  const groupRatesHz = {};
  for (const [k, count] of Object.entries(maxGroupCounts)) {
    groupRatesHz[k] = durationSec > 0 ? round(count / durationSec, 2) : 0;
  }

  return {
    empty: false,
    source,
    durationSec: round(durationSec, 1),
    totalRecords: valid.length,
    sampleCount: samples.length,
    pulseMissing,
    pulse: {
      validSampleCount: validPulseCount,
      firstPulseSec: firstPulseMs !== null ? round(firstPulseMs / 1000, 1) : null,
      firstStablePulseSec: firstStablePulseMs !== null ? round(firstStablePulseMs / 1000, 1) : null,
      maxRawConfidence: round(maxRawPulseConf, 1),
      sawRawValue: sawRawPulseValue,
      sawRawStable: sawRawPulseStable,
      sawTraceValue: sawPulseTrace,
      pulseStillSamples,
      pulseStillOkSamples,
      pulseStillBpm: summarizeNumbers(pulseStillBpms),
    },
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
      faceSeconds: round(faceWeakMs / 1000, 1),
      facePercent: durationSec > 0 ? round((faceWeakMs / 1000 / durationSec) * 100, 1) : 0,
      faceCodes: faceWeakCodeCounts,
      longestOkSec,
      longestFaceOkSec,
    },
    diagnostics: {
      present:
        hasDiagnostics ||
        sdkSessionStarts.length > 0 ||
        sdkStatuses.length > 0 ||
        sdkValidations.length > 0 ||
        sdkErrors.length > 0,
      sessionStart: sdkSessionStarts[0] || null,
      fps: summarizeNumbers(fpsValues),
      frameWidth,
      frameHeight,
      framesSentThrough: maxFramesSent,
      framesDropped: maxFramesDropped,
      metricsPackets: maxMetricsPackets,
      groupCounts: maxGroupCounts,
      groupRatesHz,
      lastErrorCode: lastDiagErrorCode,
      sdkStatuses: sdkStatuses.map((s) => ({
        tSec: round((s.tMs - firstT) / 1000, 1),
        status: s.status,
        statusCode: s.statusCode,
      })),
      sdkValidations: sdkValidations.map((v) => ({
        tSec: round((v.tMs - firstT) / 1000, 1),
        code: v.validationCode || VALIDATION_CODE_TO_KEY[v.validationCodeInt] || String(v.validationCodeInt),
        codeInt: v.validationCodeInt,
        hint: v.hint,
      })),
      sdkErrors: sdkErrors.map((e) => ({
        tSec: round((e.tMs - firstT) / 1000, 1),
        code: e.errorCode,
        message: e.errorMessage,
        retryable: e.retryable,
      })),
      statusTimeline: statusTimeline.map((seg) => ({
        code: seg.code,
        startSec: round((seg.startMs - firstT) / 1000, 1),
        durSec: round((seg.endMs - seg.startMs) / 1000, 2),
        samples: seg.samples,
      })),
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

/**
 * Replay recorded raw chest trace + validation codes from a tune file through
 * the current SmartSpectraSignalMapper so before/after breath-gate and
 * short-fault-grace numbers can be proven directly on real camera data.
 */
export function replayTuneRecords(records) {
  const keyToInt = Object.fromEntries(
    Object.entries(VALIDATION_CODE_TO_KEY).map(([k, v]) => [v, Number(k)]),
  );
  const valid = records.filter((r) => r && typeof r === 'object' && Number.isFinite(r.tMs));
  valid.sort((a, b) => a.tMs - b.tMs);
  if (valid.length === 0) return [];

  const mapper = new SmartSpectraSignalMapper();
  mapper.setCameraActive(true, valid[0].tMs);

  return valid.map((r) => {
    if (r.event !== 'sample') return r;
    const vInt = keyToInt[r.quality?.validationCode] ?? 10;
    mapper.onValidationStatus(vInt, '', r.tMs);
    if (r.breath?.rawTrace != null) {
      mapper.pushBreathTraceSample(r.breath.rawTrace, r.tMs, Boolean(r.breath.stable), r.tMs);
    }
    if (r.breath?.rateBpm != null && r.quality?.validationCode === 'OK') {
      mapper.lastBreathRate = r.breath.rateBpm;
      mapper.lastBreathRateConf = Number.isFinite(r.breath.rateConfidence)
        ? r.breath.rateConfidence
        : Number(r.breath.quality ?? 0);
      mapper.lastBreathStable = Boolean(r.breath.stable);
    }
    if (r.pulse) {
      mapper.onMetrics({ cardio: { pulseRate: [{
        value: r.pulse.rawValue ?? r.pulse.bpm,
        confidence: r.pulse.rawConfidence ?? r.pulse.quality,
        stable: r.pulse.rawStable ?? r.pulse.stable,
      }] } }, r.tMs);
    }
    const f = mapper.getFrame(r.tMs);
    return {
      ...r,
      breath: {
        ...r.breath,
        activity: f.breath.activity,
        exhaling: f.breath.exhaling,
        holding: f.breath.holding,
        quality: f.breath.quality,
        stable: f.breath.stable,
      },
      quality: {
        overall: f.overallQuality,
        judgingReady: f.judgingReady,
        breathReady: f.breathJudgingReady,
        faceReady: f.faceJudgingReady,
        pulseReady: f.pulseJudgingReady,
        validationCode: f.validation.code,
      },
    };
  });
}

export function formatTuneReport(summary, fileLabel = '') {
  if (summary.empty) {
    return `Play Dead tune summary (${fileLabel}): no valid records found.`;
  }

  const lines = [];
  // FIRST LINE WARNING whenever pulse is missing!
  if (summary.pulseMissing) {
    lines.push(
      `WARNING: NO PULSE READING IN THIS RUN (0 valid pulse samples over ${summary.durationSec} s; pulse baseline is empty; longest clean OK stretch ${summary.weakSignal.longestOkSec} s).`,
    );
  }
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

  lines.push('2. Reading Delay & Pulse');
  lines.push(
    `   Breathe -> Hold lag : ${summary.delay.toHoldSec ? `${summary.delay.toHoldSec.median} s median (n=${summary.delay.toHoldSec.count})` : 'n/a'}`,
  );
  lines.push(
    `   Hold -> Breathe lag : ${summary.delay.toBreatheSec ? `${summary.delay.toBreatheSec.median} s median (n=${summary.delay.toBreatheSec.count})` : 'n/a'}`,
  );
  lines.push(
    `   Pulse first reading : ${summary.pulse.firstPulseSec !== null ? `${summary.pulse.firstPulseSec} s` : 'NONE (MISSING)'} (stable at ${summary.pulse.firstStablePulseSec !== null ? `${summary.pulse.firstStablePulseSec} s` : 'none'})`,
  );
  lines.push(
    `   Raw pulse status    : validSamples=${summary.pulse.validSampleCount}, maxRawConf=${summary.pulse.maxRawConfidence}, sawRawValue=${summary.pulse.sawRawValue}, sawRawStable=${summary.pulse.sawRawStable}, sawTrace=${summary.pulse.sawTraceValue}`,
  );
  if (summary.pulse.pulseStillSamples > 0) {
    lines.push(
      `   30s Pulse-still step: ${summary.pulse.pulseStillOkSamples}/${summary.pulse.pulseStillSamples} OK samples, pulse median=${summary.pulse.pulseStillBpm?.median ?? 'none'}`,
    );
  }
  lines.push('');

  lines.push('3. Weak Signal Time');
  const codeParts = Object.entries(summary.weakSignal.codes)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  lines.push(
    `   Breath weak time : ${summary.weakSignal.seconds} s (${summary.weakSignal.percent}% of run)${codeParts ? ` [${codeParts}]` : ''}`,
  );
  const faceParts = Object.entries(summary.weakSignal.faceCodes)
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
  lines.push(
    `   Face weak time   : ${summary.weakSignal.faceSeconds} s (${summary.weakSignal.facePercent}% of run)${faceParts ? ` [${faceParts}]` : ''}`,
  );
  lines.push(
    `   Longest stretches: clean OK ${summary.weakSignal.longestOkSec} s | face-OK (OK or chest-only) ${summary.weakSignal.longestFaceOkSec} s`,
  );
  lines.push('');

  lines.push('4. Stream & Status Diagnostics');
  const d = summary.diagnostics;
  if (d.present) {
    if (d.sessionStart) {
      const s = d.sessionStart;
      lines.push(
        `   Session : SDK v${s.sdkVersion ?? '?'} | metrics=${JSON.stringify(s.requestedMetrics || [])} | cameras=${s.cameraCount ?? '?'} | cacheFiles=${s.sdkCacheFileCount ?? '?'}`,
      );
    }
    const fpsStr = d.fps
      ? `median ${d.fps.median} fps (min ${d.fps.min} .. max ${d.fps.max})`
      : 'n/a';
    const sizeStr = d.frameWidth && d.frameHeight ? `${d.frameWidth}x${d.frameHeight}` : 'n/a';
    lines.push(
      `   Video   : ${sizeStr} | ${fpsStr} | sent=${d.framesSentThrough} dropped=${d.framesDropped} | metricsPackets=${d.metricsPackets}`,
    );
    const groupEntries = Object.entries(d.groupCounts);
    if (groupEntries.length > 0) {
      const gStr = groupEntries
        .map(([k, v]) => `${k}=${v} (${d.groupRatesHz[k]}/s)`)
        .join(', ');
      lines.push(`   Groups  : ${gStr}`);
    }
    if (d.sdkStatuses.length > 0) {
      lines.push(
        `   Status  : ${d.sdkStatuses.map((s) => `${s.tSec}s:${s.status}`).join(' -> ')}`,
      );
    }
    if (d.sdkValidations.length > 0) {
      const topVals = d.sdkValidations.slice(0, 20).map((v) => `${v.tSec}s:${v.code}`);
      lines.push(
        `   Val log : ${topVals.join(', ')}${d.sdkValidations.length > 20 ? ` (+${d.sdkValidations.length - 20} more)` : ''}`,
      );
    }
    if (d.sdkErrors.length > 0) {
      for (const e of d.sdkErrors) {
        lines.push(`   SDK ERR : [${e.tSec}s] code=${e.code} retryable=${e.retryable}: ${e.message}`);
      }
    } else {
      lines.push(`   SDK ERR : none`);
    }
  } else {
    lines.push('   (Older log format: no FPS/frame-size/group-count diagnostics recorded.)');
  }
  const faultsOnly = d.statusTimeline.filter((seg) => seg.code !== 'OK');
  if (faultsOnly.length > 0) {
    const segStr = faultsOnly
      .slice(0, 16)
      .map((seg) => `${seg.startSec}s:${seg.code}(${seg.durSec}s)`)
      .join(', ');
    lines.push(
      `   Faults  : ${segStr}${faultsOnly.length > 16 ? ` (+${faultsOnly.length - 16} more)` : ''}`,
    );
  } else {
    lines.push('   Faults  : none');
  }
  lines.push('');

  if (summary.face.smileDuringSmile || summary.face.talkHitRateDuringTalk !== null) {
    lines.push('5. Warm-Up Face Checks');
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

  lines.push('6. Judgements');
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

  lines.push('7. Flagged Wrong Judgements & Run Faults');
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
  const args = process.argv.slice(2);
  const doReplay = args.includes('--replay');
  const target = args.find((a) => !a.startsWith('--'));
  if (!target) {
    console.error('Usage: node scripts/read-tune.mjs [--replay] <path-to-tune.jsonl>');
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

  if (doReplay) {
    const replayed = replayTuneRecords(records);
    const after = analyzeTuneRecords(replayed);
    console.log('\n--- REPLAY COMPARISON (BEFORE -> AFTER) ---');
    console.log(
      `Breath weak time : ${summary.weakSignal.seconds} s (${summary.weakSignal.percent}%) -> ${after.weakSignal.seconds} s (${after.weakSignal.percent}%)`,
    );
    console.log(
      `Face weak time   : ${summary.weakSignal.faceSeconds} s -> ${after.weakSignal.faceSeconds} s (${after.weakSignal.facePercent}%)`,
    );
    console.log(
      `OK false pauses  : ${summary.weakSignal.codes.OK ?? 0} -> ${after.weakSignal.codes.OK ?? 0}`,
    );
    console.log(
      `Breathe / Hold   : ${summary.breatheStats?.median} / ${summary.holdStats?.median} -> ${after.breatheStats?.median} / ${after.holdStats?.median}`,
    );
    console.log(
      `Overlap          : ${summary.overlapPct}% (${summary.separationVerdict}) -> ${after.overlapPct}% (${after.separationVerdict})`,
    );
  }
}
