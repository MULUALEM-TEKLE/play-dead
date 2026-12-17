#!/usr/bin/env node
// Measure a captured run's sound with ffmpeg only:
//   node scripts/sound/check-run.mjs <dir> <route>   (reads <route>.json and <route>.mp4)
// Prints loudness and peaks, and a table of each bear step: its contact time
// (the frame the paw lands) against the onset found in the film's own audio.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [dir, route] = process.argv.slice(2);
const run = JSON.parse(fs.readFileSync(path.join(dir, route + '.json'), 'utf8'));
const film = path.join(dir, route + '.mp4');
const stem = path.join(dir, route + '-steps.wav');
const SR = 48000, FPS = run.fps ?? 30;

// ebur128 writes its summary to stderr.
const loud = (() => {
  const r = execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -i "${film}" -af ebur128=peak=true+sample -f null - 2>&1`], { encoding: 'utf8', maxBuffer: 1 << 28 });
  const sum = r.slice(r.lastIndexOf('Summary:'));
  const num = re => Number(sum.match(re)?.[1]);
  return { integrated: num(/I:\s+(-?[\d.]+) LUFS/), range: num(/LRA:\s+(-?[\d.]+) LU/), truePeak: num(/True peak:\s+Peak:\s+(-?[\d.]+)/), samplePeak: num(/Sample peak:\s+Peak:\s+(-?[\d.]+)/) };
})();

// Decoded film audio, mono, for onsets. The film's audio starts at its first frame.
// Onsets come from the steps-only stem the capture rendered through the same chain.
const pcm = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', fs.existsSync(stem) ? stem : film, '-f', 'f32le', '-ac', '1', '-ar', String(SR), '-'], { maxBuffer: 1 << 28 });
const x = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
const start = ((run.first ?? 1) - 1) / FPS;
// 2 ms energy envelope after a first difference (keeps the step's crunch, drops the wind's rumble).
const W = 48;
const env = new Float32Array(Math.floor(x.length / W));
for (let i = 0; i < env.length; i++) {
  let s = 0;
  for (let j = i * W + 1; j < (i + 1) * W; j++) s += (x[j] - x[j - 1]) ** 2;
  env[i] = s / W;
}
const db = v => 10 * Math.log10(v + 1e-14);
function onset(at) {
  // The quietest 1 ms in the 60 ms before the contact is the floor (a tail may still ring);
  // the onset is the first 1 ms that rises 12 dB over it, from 40 ms before to 60 ms after.
  const c = Math.round((at - start) * SR / W);
  const i0 = c - 40, i1 = c + 60;
  if (c - 60 < 0 || i1 >= env.length) return null;
  const floor = Math.min(...env.slice(c - 60, c - 40));
  for (let i = i0; i < i1; i++) if (db(env[i]) - db(floor) > 12 && db(env[i]) > -90) return start + i * W / SR;
  return null;
}
const steps = run.events.filter(e => e.cue.type === 'step' && e.cue.who !== 'eagle');
const rows = steps.map(({ at, cue }) => {
  const o = onset(at);
  return { contactFrame: Math.round(at * FPS), contact: at, paw: cue.paw, dist: cue.dist, onset: o, offsetMs: o == null ? null : (o - at) * 1000 };
});
const found = rows.filter(r => r.offsetMs != null);
const within = found.filter(r => Math.abs(r.offsetMs) <= 1000 / FPS);
const out = { route, loudness: loud, clipped: loud.samplePeak >= 0, steps: rows.length, found: found.length, withinOneFrame: within.length };
fs.writeFileSync(path.join(dir, route + '-sound.json'), JSON.stringify({ ...out, rows }, null, 1));
console.log(JSON.stringify(out));
console.log('| # | Paw | Distance m | Contact frame | Contact s | Audio onset s | Offset ms |');
console.log('|---:|---|---:|---:|---:|---:|---:|');
rows.forEach((r, i) => console.log(`| ${i + 1} | ${['FL', 'FR', 'HL', 'HR'][r.paw] ?? '?'} | ${r.dist.toFixed(1)} | ${r.contactFrame} | ${r.contact.toFixed(3)} | ${r.onset?.toFixed(3) ?? 'under the wind'} | ${r.offsetMs?.toFixed(1) ?? '–'} |`));
