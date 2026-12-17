#!/usr/bin/env node
// Each eagle sound cue in a captured run against the clip contact it belongs to:
//   node scripts/eagle/check-cues.mjs <run.json>
// The visit clock is rebuilt from the run's phase log with the visit's own mapping.
import fs from 'node:fs';
import C from '../../src/scene/eagle-sound-contacts.json' with { type: 'json' };
import { timeAt } from '../../src/scene/vulture-visit.mjs';

const run = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const fps = run.fps ?? 30;
const contacts = [...C.wingBeats.map(t => ['wing', t]), ['land', C.land], ['hop push', C.hopUp], ['hop land', C.hopDown], ['takeoff', C.takeOff - 0.07]];
const rows = [];
for (const { at, cue } of run.events) {
  if (!['wing', 'land', 'takeoff', 'ruff'].includes(cue.type) && !(cue.type === 'step' && cue.who === 'eagle' && cue.gain)) continue;
  const p = run.phases.filter(x => x.at <= at).at(-1);
  const clip = timeAt(p.phase, at - p.at);
  if (cue.type === 'ruff' && p.phase !== 'fly') continue;
  const [name, t] = contacts.reduce((a, b) => (Math.abs(b[1] - clip) < Math.abs(a[1] - clip) ? b : a));
  rows.push({ at, type: cue.type, phase: p.phase, clip, contact: name, contactClip: t, offsetMs: (clip - t) * 1000 });
}
console.log('| Run s | Cue | Phase | Visit clip s | Contact | Contact clip s | Offset ms (clip) |');
console.log('|---:|---|---|---:|---|---:|---:|');
for (const r of rows) console.log(`| ${r.at.toFixed(3)} | ${r.type} | ${r.phase} | ${r.clip.toFixed(3)} | ${r.contact} | ${r.contactClip.toFixed(3)} | ${r.offsetMs.toFixed(1)} |`);
console.log(`\nOne film frame is ${(1000 / fps).toFixed(1)} ms; the clip clock runs at most 1x real time here.`);
