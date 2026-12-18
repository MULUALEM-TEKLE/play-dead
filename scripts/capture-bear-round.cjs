'use strict';
// PLAY_DEAD_NO_KEYCHAIN=1 PLAY_DEAD_ROUND_CAPTURE=1 pnpm run start:muted --force-simulated --width 1920 --height 1080 --force-device-scale-factor=1
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

function timing(frames) {
  const ms = frames.reduce((sum,n) => sum+n,0);
  const a = [...frames].sort((a,b) => a-b);
  const pct = q => a[Math.ceil(a.length*q)-1];
  return { frames:a.length, fps:+(a.length*1000/ms).toFixed(1), median:pct(.5),
    p95:pct(.95), p99:pct(.99), worst:a.at(-1), over33:a.filter(n=>n>33).length };
}

module.exports = async function capture(win, app) {
  const wc = win.webContents;
  const errors = [];
  const js = code => wc.executeJavaScript(code);
  wc.on('console-message', ({ level, message }) => {
    if (level === 'error') errors.push(message);
    if (level === 'error' || level === 'warning') console.error(level, message);
  });
  await once(wc, 'did-finish-load');
  for (let i=0; i<300 && !(await js('!!window.roundQA')); i++) await delay(100);
  if (!await js('!!window.roundQA')) throw new Error('No round scene available');
  const date = new Date();
  const stamp = new Date(date - date.getTimezoneOffset()*60000).toISOString()
    .slice(0,19).replace(/[-:]/g,'').replace('T','-');
  const preview = process.env.PLAY_DEAD_PREVIEW === '1';
  const dir = process.env.PLAY_DEAD_SHOT_DIR || path.join('_','shots',stamp + (preview ? '-preview' : '-game'));
  fs.mkdirSync(dir,{recursive:true});
  console.log('Saving to',dir);
  const file = name => path.join(dir,name);
  const save = (name,data) => fs.writeFileSync(file(name+'.json'),JSON.stringify(data,null,2));
  if (process.env.PLAY_DEAD_DEMO) {
    await require('./capture-demo.cjs')(win, file, process.env.PLAY_DEAD_DEMO);
    if (errors.length) throw new Error('Renderer errors during capture');
    app.quit();
    return;
  }
  if (!win.isVisible() || win.getContentSize().join()!=='1920,1080' || !wc.isAudioMuted())
    throw new Error('Need a visible muted 1920×1080 window');
  const bird = await js('roundQA.hasVulture');
  console.log('Second visit',bird);
  const routes = (process.env.PLAY_DEAD_ROUTES?.split(',') ?? ['won','bear','bird']).filter(r => bird || r !== 'bird');
  if (!preview && process.env.PLAY_DEAD_VIDEO_ONLY !== '1') {
    // Allow the consent screen to paint before clicking Play. Time
    // everything from Start Check through the result, including scene cuts.
    for (const route of process.env.PLAY_DEAD_BENCH_WIN === '1' ? ['won'] : routes) {
      if (route !== 'won') await js('roundQA.returnToConsent()');
      await delay(2000);
      const load = os.loadavg();
      const result = await js('roundQA.measure('+JSON.stringify(route)+')');
      const {framesMs,changes,outcome,visibility,drawingBuffer} = result;
      const parts = {};
      changes.forEach(({phase,frame},i) => {
        parts[phase] = timing(framesMs.slice(frame-1,(changes[i+1]?.frame ?? framesMs.length+1)-1));
      });
      console.log(route, timing(framesMs), parts);
      save('perf-'+route, {load,parts,...result});
      if (outcome !== (route==='won' ? 'passed':'failed') || visibility.join()!=='visible' ||
          drawingBuffer.join()!=='1920,1080' ||
          Math.abs(parts.approach.frames / parts.approach.fps - 23) > 0.5)
        throw new Error('Invalid run');
    }
  }
  if (process.env.PLAY_DEAD_BENCH_ONLY === '1') {
    if (errors.length) throw new Error('Renderer error');
    app.quit();
    return;
  }
  const ffmpeg = (...args) => execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...args]);
  const stills = [
    ['won','valley',1.25,'01-valley'],
    ['won','approach',9,'02-bear-far'],
    ['won','sniff_1',1.3,'03-bear-close'],
    ['bear','result',0.5,'04-bear-caught'],
    ['won','land',5.7,'05-vulture-standing'],
    ['won','stare_1',1.1,'06-vulture-eye'],
    ['won','approach',21,'walk-1-paws-in-snow'],
    ['won','victory_depart',6.25,'walk-2-walk-off-starts'],
    ['won','rest',2.0,'walk-3-follow-the-bear'],
    ['won','rest',5.0,'walk-4-view-lifts'],
    ['won','land',1.2,'walk-5-eagle-lands'],
    ['won','land',0.55,'walk-6-eagle-downstroke'],
    ['won','fly',6.975,'walk-7-eagle-takeoff-downstroke'],
    ['bear','hit',0,'att-0-bear-hit-frame'],
    ['bear','fail_offended',0.8,'att-1-bear-swipe'],
    ['bear','fail_offended',1.5,'att-2-claw-marks'],
    ['bird','flustered',0.8,'att-3-eagle-crack'],
    ['bear','fail_offended',1.8,'att-4-red-pulse-peak'],
  ];
  const clipsOnly = process.env.PLAY_DEAD_CLIPS_ONLY === '1';
  for (const route of routes) {
    if (clipsOnly && route === 'won') continue;
    const temp = file(route);
    fs.mkdirSync(temp);
    await js('roundQA.prepare('+JSON.stringify(route)+')');
    const frames = [];
    let state, last, first;
    while ((state?.frame ?? 0)<180*30 && !state?.done) {
      const skipTo = route==='bear' ? 65 : route==='bird' ? 109 : 0;
      if (!state && !preview && skipTo) {
        // Advance in short batches. Keep the renderer responsive while
        // sampling every cue and both channels before the clip starts.
        for (let second=1; second<skipTo; second++) await js('roundQA.take(30)');
      }
      state = await js(preview || (!state && skipTo) ? 'roundQA.take(30)' : 'roundQA.take(1)');
      if (!preview && !first && skipTo && state.phase !== (route === 'bear' ? 'sniff_2' : 'blink_break'))
        throw new Error('Unexpected clip start '+JSON.stringify(state));
      frames.push(state);
      const {phase,frame,elapsed} = state;
      if (!first) { first = frame; await delay(100); }
      let image, jpg;
      for (let i=0; i<6; i++) {
        image = await wc.capturePage();
        jpg = image.toJPEG(94);
        if (!last?.equals(jpg)) break;
        await delay(12);
      }
      if (last?.equals(jpg)) throw new Error('Stale compositor frame '+frame);
      last = jpg;
      if (!image.getScaleFactors().includes(1) || image.getSize().width!==1920 || image.getSize().height!==1080)
        throw new Error('Use --force-device-scale-factor=1');
      fs.writeFileSync(path.join(temp,String(frame).padStart(4,'0')+'.jpg'),jpg);
      if (frame%600===0) console.log(route,frame,phase);
      for (const [run,key,at,name] of stills) {
        const now = key==='hit' ? state.swipeHit : phase===key && elapsed>=at;
        if (route===run && now && !fs.existsSync(file(name+'.png'))) {
          fs.writeFileSync(file(name+'.png'),image.toPNG());
        }
      }
      if (preview && route==='bird' && frame===30) {
        state = await js('roundQA.take(3000)');
      }
    }
    if (!state?.done || state.outcome!==(route==='won' ? 'passed':'failed')) throw new Error('Unexpected outcome');
    if (preview) {
      save(route,frames);
      const audio = await js('roundQA.finish(false)');
      console.log(route,state,'audio peak',audio.peak);
      if (audio.peak>=1 || !audio.peak) throw new Error('Bad audio');
      continue;
    }
    const {pcm,stepsPcm,...result} = await js('roundQA.finish()');
    console.log(route,state,result.peak,result.phases);
    save(route,{...result,first,frames});
    if (result.peak>=1 || !result.peak) throw new Error('Bad audio');
    const audio = path.join(temp,'audio.pcm');
    fs.writeFileSync(audio,Buffer.from(pcm,'base64'));
    const stem = path.join(temp,'steps.f32');
    fs.writeFileSync(stem,Buffer.from(stepsPcm,'base64'));
    ffmpeg('-f','f32le','-ar','48000','-ac','1','-i',stem,'-ss',String((first-1)/30),file(route+'-steps.wav'));
    ffmpeg('-framerate','30','-start_number',String(first),'-i',path.join(temp,'%04d.jpg'),
      '-ss',String((first-1)/30),'-f','s16le','-ar','48000','-ac','2','-i',audio,
      '-c:v','libx264','-threads','5','-preset','fast','-crf','17','-pix_fmt','yuv420p',
      '-c:a','aac','-b:a','192k','-movflags','+faststart',file(route+'.mp4'));
    fs.rmSync(temp,{recursive:true});
  }
  if (bird && !preview && !clipsOnly) {
    ffmpeg('-pattern_type','glob','-i',file('0*.png'), '-vf','scale=768:432,tile=2x3:padding=4','-frames:v','1','-q:v','2',file('sheet.jpg'));
  }
  if (errors.length) throw new Error('Renderer errors during capture');
  app.quit();
};
