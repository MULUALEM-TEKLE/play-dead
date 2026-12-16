'use strict';
// PLAY_DEAD_NO_KEYCHAIN=1 PLAY_DEAD_ROUND_CAPTURE=1 pnpm run start:muted --width 1920 --height 1080 --force-device-scale-factor=1
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function capture(win, app) {
  const wc = win.webContents;
  const errors = [];
  const js = code => wc.executeJavaScript(code);
  wc.on('console-message', ({ level, message }) => {
    if (level === 'error') errors.push(message);
    if (level === 'error' || level === 'warning') console.error(level, message);
  });
  await once(wc, 'did-finish-load');
  for (let i = 0; i < 150 && !(await js('!!window.roundQA')); i++) await delay(100);
  if (!await js('!!window.roundQA')) throw new Error('No round scene available');
  const date = new Date();
  const stamp = new Date(date - date.getTimezoneOffset() * 60000).toISOString()
    .slice(0, 19).replace(/[-:]/g, '').replace('T', '-');
  const dir = path.join('_', 'shots', stamp + '-bear-round');
  fs.mkdirSync(dir, { recursive: true });
  console.log('Saving to', dir);
  const file = name => path.join(dir, name);
  const save = (name, data) => fs.writeFileSync(file(name + '.json'), JSON.stringify(data, null, 2));
  const preview = process.env.PLAY_DEAD_PREVIEW === '1';
  const hash = () => createHash('sha256').update(fs.readFileSync('assets/own/bear.glb')).digest('hex');
  const bearHash = hash();
  if (!preview && process.env.PLAY_DEAD_VIDEO_ONLY !== '1') {
    if (!win.isVisible() || win.getContentSize().join() !== '1920,1080') throw new Error('Need visible 1920×1080');
    for (const fail of [false, true]) {
      const result = await js(`roundQA.measure(${fail})`);
      save(fail ? 'perf-lost' : 'perf-won', { bearHash, ...result });
      const { framesMs, changes, ...summary } = result;
      console.log(summary);
      if (result.outcome !== (fail ? 'failed' : 'passed')) throw new Error('Unexpected result');
    }
  }
  if (process.env.PLAY_DEAD_BENCH_ONLY === '1') {
    app.quit();
    return;
  }
  for (const fail of [false, true]) {
    const stem = fail ? 'lost' : 'won';
    const temp = path.join(dir, stem);
    fs.mkdirSync(temp);
    await js(`roundQA.prepare(${fail})`);
    const picks = [1, 6.2, 11, 14.5, 16.7, 18.5, 21.2, 22.8, 25.1, 26.1, 30.35, 32,
      36.7, 37.8, 40.4, 44.2, 46.8, 48.8, 51.4, 53.5, 55.2, 56.3, 57.7, 58.7, 59.7,
      60.8, 61.8, 62.8, 63.8, 64.8, 66.2];
    const frames = [];
    let count = 0, last;
    while (count < 80 * 30) {
      const n = preview && picks.length ? Math.max(1, Math.round(picks.shift() * 30) - count) : 1;
      const state = await js(`roundQA.take(${n})`);
      count = state.frame;
      frames.push(state);
      if (count === n) await delay(120);
      // capturePage can return the previous compositor frame on a busy GPU.
      let image, jpg;
      for (let i = 0; i < 6; i++) {
        image = await wc.capturePage();
        jpg = image.toJPEG(94);
        if (!last?.equals(jpg)) break;
        await delay(12);
      }
      if (last?.equals(jpg)) throw new Error('Stale compositor frame ' + count);
      last = jpg;
      const size = image.getSize();
      if (count === n) console.log('Frame size', size, image.getScaleFactors());
      if (!image.getScaleFactors().includes(1)) throw new Error('Use --force-device-scale-factor=1');
      fs.writeFileSync(path.join(temp, String(count).padStart(4, '0') + '.jpg'), jpg);
      if (count % 300 === 0) console.log(stem, count, state.phase);
      if (state.done) break;
    }
    const { pcm, ...result } = await js('roundQA.finish()');
    console.log(stem, count, result.outcome, result.cause, 'peak', result.peak, result.phases);
    save(stem, { bearHash, ...result, frames });
    if (result.outcome !== (fail ? 'failed' : 'passed') || result.peak >= 1 || !result.peak) {
      throw new Error('Unexpected outcome or bad audio');
    }
    const audio = path.join(temp, 'audio.pcm');
    fs.writeFileSync(audio, Buffer.from(pcm, 'base64'));
    if (preview) continue;
    const ffmpeg = (...args) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
    ffmpeg('-framerate', '30', '-start_number', '1', '-i', path.join(temp, '%04d.jpg'),
      '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', audio,
      '-c:v', 'libx264', '-threads', '5', '-preset', 'fast', '-crf', '17', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', file(stem + '.mp4'));
    const times = [1, 10, 16.6, 22.9, 25.75, 30.4, 39.5, 46.65, 52.6, 55.15, fail ? 61.6 : 60.8, count / 30 - 0.75];
    const select = times.map(t => 'eq(n\\,' + Math.round(30 * t) + ')').join('+');
    ffmpeg('-i', file(stem + '.mp4'), '-vf', 'select=' + select + ',scale=640:360,tile=3x4',
      '-frames:v', '1', '-q:v', '2', file(stem + '-sheet.jpg'));
    fs.rmSync(temp, { recursive: true });
  }
  if (errors.length) throw new Error('Renderer errors during capture');
  if (bearHash !== hash()) throw new Error('Model changed during capture');
  app.quit();
};
