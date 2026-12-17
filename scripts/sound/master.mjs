#!/usr/bin/env node
// Measure the fal takes in _/sound-takes, keep the best take per clip, cut steps
// and wing beats into single hits, fold loops, and write the game's own clips
// to assets/sound (Ogg Opus) with assets/sound/sounds.json.
//   node scripts/sound/master.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const takes = path.join(root, '_/sound-takes');
const out = path.join(root, 'assets/sound');
const SR = 48000;
const spec = JSON.parse(fs.readFileSync(path.join(root, 'scripts/sound/prompts.json'), 'utf8'));
fs.mkdirSync(out, { recursive: true });

const decode = (file, ch = 1) => {
  const buf = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-f', 'f32le', '-ac', String(ch), '-ar', String(SR), '-'], { maxBuffer: 1 << 28 });
  return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
};
const encode = (name, data, ch = 1) => {
  const tmp = path.join(takes, name + '.f32');
  fs.writeFileSync(tmp, Buffer.from(data.buffer, data.byteOffset, data.byteLength));
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', String(ch), '-i', tmp,
    '-c:a', 'libopus', '-b:a', ch === 2 ? '96k' : '64k', path.join(out, name + '.ogg')]);
  fs.rmSync(tmp);
};
const db = v => 20 * Math.log10(Math.max(v, 1e-9));

// 10 ms RMS envelope.
function envelope(x, win = 480) {
  const env = new Float32Array(Math.floor(x.length / win));
  for (let i = 0; i < env.length; i++) {
    let s = 0;
    for (let j = i * win; j < (i + 1) * win; j++) s += x[j] * x[j];
    env[i] = Math.sqrt(s / win);
  }
  return env;
}
function measure(x) {
  let peak = 0, clipped = 0, d = 0, e = 0;
  for (let i = 0; i < x.length; i++) {
    const a = Math.abs(x[i]);
    if (a > peak) peak = a;
    if (a > 0.985) clipped++;
    e += x[i] * x[i];
    if (i) d += (x[i] - x[i - 1]) ** 2;
  }
  const env = envelope(x);
  const top = Math.max(...env);
  const active = env.filter(v => v > top * 0.03).length / env.length; // within 30 dB of the loudest 10 ms
  // Loudest 200 ms window, the one-shot level.
  let loud = 0;
  for (let i = 0; i + 20 <= env.length; i++) {
    let s = 0;
    for (let j = i; j < i + 20; j++) s += env[j] * env[j];
    loud = Math.max(loud, Math.sqrt(s / 20));
  }
  return { peak, clipped, active, loud, bright: d / Math.max(e, 1e-12), crest: peak / Math.sqrt(e / x.length) };
}
// Gain so the loudest 200 ms sits at `target` dBFS RMS, with the peak at most -1 dBFS.
function level(x, target) {
  const m = measure(x);
  const g = Math.min(10 ** ((target - db(m.loud)) / 20), 10 ** (-1 / 20) / m.peak);
  return x.map(v => v * g);
}
// Start 2 ms before the first sound, end where it fades out, with short fades.
function trim(x, floorDb = -45) {
  const env = envelope(x, 96);
  const top = Math.max(...env);
  const on = env.findIndex(v => db(v / top) > floorDb + 15);
  let off = env.length - 1;
  while (off > on && db(env[off] / top) < floorDb) off--;
  const a = Math.max(0, on * 96 - 96);
  const b = Math.min(x.length, (off + 4) * 96);
  return fade(x.slice(a, b), 0.001, 0.04);
}
function fade(x, inSec, outSec) {
  const y = Float32Array.from(x);
  const n = Math.floor(inSec * SR), m = Math.min(y.length, Math.floor(outSec * SR));
  for (let i = 0; i < n && i < y.length; i++) y[i] *= i / n;
  for (let i = 0; i < m; i++) y[y.length - 1 - i] *= i / m;
  return y;
}
// Single hits from a train: onsets after at least `gap` s of low level.
function slice(x, { gap = 0.22, max = 0.7, rel = 0.18 } = {}) {
  const win = 96, env = envelope(x, win);
  const top = Math.max(...env);
  const hits = [];
  let last = -1e9;
  for (let i = 1; i < env.length; i++) {
    if (env[i] > top * rel && env[i - 1] <= top * rel && (i - last) * win / SR > gap) { hits.push(i); last = i; }
  }
  return hits.map((h, k) => {
    // Walk back to where the hit leaves the floor.
    let s = h;
    while (s > 0 && env[s - 1] < env[s] && env[s - 1] > top * 0.02) s--;
    const end = Math.min(hits[k + 1] ? hits[k + 1] - 4 : env.length, s + Math.floor(max * SR / win));
    const part = x.slice(Math.max(0, s * win - 96), end * win);
    return fade(part, 0.001, Math.min(0.08, part.length / SR / 3));
  }).filter(p => p.length > 0.08 * SR);
}
// Fold the end over the start so the loop has no seam.
function foldLoop(x, ch, sec = 1.5) {
  const n = Math.floor(sec * SR) * ch;
  const body = x.slice(0, x.length - n);
  for (let i = 0; i < n; i++) {
    const t = Math.floor(i / ch) / (n / ch);
    body[i] = body[i] * Math.sqrt(t) + x[x.length - n + i] * Math.sqrt(1 - t);
  }
  return body;
}

const report = [];
const sounds = {};
const pick = id => {
  const rows = [1, 2, 3].map(take => {
    const file = path.join(takes, `${id}-${take}.mp3`);
    const m = measure(decode(file));
    // Fewest clipped samples, then the fullest take; dull wins a tie over hiss.
    const score = -m.clipped / 50 + m.active - Math.max(0, m.bright - 0.6);
    return { id, take, ...m, score };
  });
  rows.sort((a, b) => b.score - a.score);
  report.push(...rows.map((r, i) => ({ ...r, kept: i === 0 })));
  return rows[0].take;
};

// Family levels (loudest 200 ms, dBFS RMS) before the engine's own mix gains.
const TARGET = { bear: -14, eagle: -16, world: -18 };
const family = id => id.split('-')[0];

const KEEP = { 'bear-sniff-close': 8, 'bear-steps-powder': 12, 'eagle-talon-steps': 8, 'eagle-wings-approach': 8 };
// Cues that repeat within seconds keep every clean take for their bag.
const MULTI = new Set(['world-heartbeat', 'bear-breath', 'bear-chest-rumble', 'bear-snort', 'bear-huff']);
const SLICED = { 'bear-sniff-close': 'bear-sniff', 'bear-steps-powder': 'bear-step', 'eagle-talon-steps': 'eagle-step', 'eagle-wings-approach': 'eagle-wing' };
for (const clip of spec.clips) {
  const { id } = clip;
  if (clip.loop) {
    const take = pick(id);
    const x = decode(path.join(takes, `${id}-${take}.mp3`), 2);
    encode(id, level(foldLoop(x, 2), -24), 2);
    sounds[id] = { files: [id], take, loop: true };
    continue;
  }
  if (SLICED[id]) {
    // Every take gives hits; keep the heaviest (most weight in the loudest 200 ms).
    const hits = [];
    for (const take of [1, 2, 3]) {
      const x = decode(path.join(takes, `${id}-${take}.mp3`));
      report.push({ id, take, ...measure(x), kept: true });
      for (const hit of slice(x, id === 'bear-steps-powder' ? { max: 0.4 } : id === 'eagle-wings-approach' ? { gap: 0.18, max: 0.5, rel: 0.25 } : id === 'bear-sniff-close' ? { gap: 0.12, max: 0.45, rel: 0.2 } : {})) {
        const m = measure(hit);
        if (!m.clipped && hit.length > 0.15 * SR) hits.push({ hit, loud: m.loud });
      }
    }
    hits.sort((a, b) => b.loud - a.loud);
    const files = hits.slice(0, KEEP[id]).map(({ hit }, i) => {
      const name = `${SLICED[id]}-${i + 1}`;
      encode(name, level(trim(hit), TARGET[family(id)]));
      return name;
    });
    sounds[SLICED[id]] = { files, from: id };
    continue;
  }
  const take = pick(id);
  const kept = MULTI.has(id) ? report.filter(r => r.id === id && !r.clipped).map(r => r.take) : [take];
  const files = kept.map((k, i) => {
    const name = i ? `${id}-${i + 1}` : id;
    encode(name, level(trim(decode(path.join(takes, `${id}-${k}.mp3`))), TARGET[family(id)]));
    return name;
  });
  sounds[id] = { files, take: kept.join(', ') };
}

fs.writeFileSync(path.join(out, 'sounds.json'), JSON.stringify(sounds, null, 1) + '\n');
fs.writeFileSync(path.join(takes, 'measure.json'), JSON.stringify(report, null, 1));
for (const r of report) {
  console.log([r.kept ? '*' : ' ', r.id.padEnd(22), r.take, 'peak', db(r.peak).toFixed(1), 'clip', r.clipped,
    'active', r.active.toFixed(2), 'bright', r.bright.toFixed(3), 'crest', db(r.crest).toFixed(1)].join(' '));
}
for (const [k, v] of Object.entries(sounds)) console.log(k, v.files.length);

// SOURCES.md: per clip the prompt, model, fal request ids, date; the kept take first.
const log = fs.readFileSync(path.join(takes, 'requests.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
const keptTake = Object.fromEntries(Object.values(sounds).filter(s => s.take).map(s => [s.files[0], s.take]));
const lines = [
  '# Sound sources',
  '',
  'Every clip in this folder was generated from a text prompt with ElevenLabs sound effects through fal',
  '(commercial use allowed on the fal model page, checked 17 Dec 2026). No recordings were uploaded.',
  'The clips ship only inside the game. Rebuild them with `node scripts/sound/master.mjs` from the takes.',
  '',
  'Cost: 318 s of audio at $0.002 a second (fal unit price) = about $0.64.',
  '',
  '| Clip | Model | Prompt | Seconds | Take kept | fal request ids (take 1, 2, 3) | Date |',
  '|---|---|---|---:|---|---|---|',
];
for (const clip of spec.clips) {
  const rows = log.filter(r => r.id === clip.id).sort((a, b) => a.take - b.take);
  const kept = keptTake[clip.id] ? String(keptTake[clip.id]) : 'all (cut into single hits)';
  lines.push(`| ${clip.id} | ${spec.model} | ${clip.text} | ${clip.sec} | ${kept} | ${rows.map(r => r.request_id).join(', ')} | ${rows[0]?.date.slice(0, 10)} |`);
}
fs.writeFileSync(path.join(out, 'SOURCES.md'), lines.join('\n') + '\n');
