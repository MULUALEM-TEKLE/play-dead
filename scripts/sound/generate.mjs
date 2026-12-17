#!/usr/bin/env node
// Generate sound takes through fal (ElevenLabs sound effects). Text prompts only.
// The key comes on stdin from the Keychain and is never written anywhere:
//   security find-generic-password -s fal-api-key -w | node scripts/sound/generate.mjs [id ...]
// Takes land in _/sound-takes/ (private); the log keeps request ids for SOURCES.md.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const spec = JSON.parse(fs.readFileSync(path.join(root, 'scripts/sound/prompts.json'), 'utf8'));
const outDir = path.join(root, '_/sound-takes');
const logPath = path.join(outDir, 'requests.jsonl');
fs.mkdirSync(outDir, { recursive: true });

const key = fs.readFileSync(0, 'utf8').trim();
if (!key) throw new Error('No key on stdin');
const only = process.argv.slice(2);
const headers = { Authorization: `Key ${key}`, 'Content-Type': 'application/json' };
const base = `https://queue.fal.run/${spec.model}`;

const jobs = [];
for (const clip of spec.clips) {
  if (only.length && !only.includes(clip.id)) continue;
  for (let take = 1; take <= spec.takes; take++) {
    const file = path.join(outDir, `${clip.id}-${take}.mp3`);
    if (!fs.existsSync(file)) jobs.push({ clip, take, file });
  }
}
const totalSec = jobs.reduce((a, j) => a + j.clip.sec, 0);
console.log(`${jobs.length} takes, ${totalSec} s, about $${(totalSec * 0.002).toFixed(3)}`);
if (totalSec * 0.002 > 2.5) throw new Error('Over budget');

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function run({ clip, take, file }) {
  const body = {
    text: clip.text, duration_seconds: clip.sec, prompt_influence: clip.influence,
    output_format: 'mp3_44100_192', loop: Boolean(clip.loop),
  };
  const sub = await fetch(base, { method: 'POST', headers, body: JSON.stringify(body) }).then(r => r.json());
  if (!sub.request_id) throw new Error(`${clip.id}: ${JSON.stringify(sub).slice(0, 300)}`);
  for (let i = 0; i < 120; i++) {
    await sleep(1500);
    const st = await fetch(sub.status_url, { headers }).then(r => r.json());
    if (st.status === 'COMPLETED') break;
  }
  const res = await fetch(sub.response_url, { headers }).then(r => r.json());
  const url = res.audio?.url;
  if (!url) throw new Error(`${clip.id}: ${JSON.stringify(res).slice(0, 300)}`);
  const bytes = Buffer.from(await fetch(url).then(r => r.arrayBuffer()));
  fs.writeFileSync(file, bytes);
  fs.appendFileSync(logPath, JSON.stringify({
    id: clip.id, take, model: spec.model, request_id: sub.request_id, sec: clip.sec,
    loop: Boolean(clip.loop), date: new Date().toISOString(), text: clip.text,
  }) + '\n');
  console.log('ok', clip.id, take, sub.request_id);
}

const queue = [...jobs];
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const job = queue.shift();
    try { await run(job); } catch (e) { console.log('fail', job.clip.id, job.take, e.message); }
  }
}));
