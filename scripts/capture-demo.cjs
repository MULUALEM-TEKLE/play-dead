'use strict';
// Run one route per fresh, forced-simulated QA window. Lossless RGB for the
// edit, plus stereo PCM and a cue sheet indexed from the first consent frame.
const fs = require('node:fs');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function captureDemo(win, file, route) {
  const wc = win.webContents;
  const js = code => wc.executeJavaScript(code);
  const uhd = process.env.PLAY_DEAD_UHD === '1';
  const routes = uhd ? ['won', 'breath', 'pulse', 'smile', 'weak', 'blink', 'proof', 'replay'] : ['won', 'bear', 'proof', 'cmp'];
  if (!routes.includes(route) || !wc.isAudioMuted() ||
      process.env.PLAY_DEAD_NO_KEYCHAIN !== '1' || !await js('roundQA.hasVulture'))
    throw new Error('Need a muted, forced-simulated two-visitor demo');
  const proof = route === 'proof';
  // Keep the badge and HUD readings legible even in a small player. Hide
  // transport controls, including the speaker mute (the mix goes to PCM).
  await wc.insertCSS(`
    #mode-badge { position: fixed; top: 20px; left: 24px; z-index: 99; font-size: 17px; }
    .hud-right > :not(#timer-pill), body:not(.playing) .hud-right,
    body:not(.playing) #bottom-hud { display: none !important; }
    #vitals-strip .vital-value { font-size: 21px; }
    #vitals-strip .vital-label, #sim-legend, #timer-pill { font-size: 15px; }
    *:not(#attack-canvas) { transition: none !important; }
  `);
  if (uhd) await wc.insertCSS('body { zoom: 2; }');
  const clean = process.env.PLAY_DEAD_CLEAN === '1';
  if (clean) await wc.insertCSS('body > *:not(#stage-canvas):not(:has(#stage-canvas)):not(#attack-canvas):not(:has(#attack-canvas)) { opacity: 0 !important; }');
  await js('roundQA.prepare(' + JSON.stringify(route) + ', true)');
  const renderer = await js(`(() => {
    const gl = document.querySelector('#stage-canvas').getContext('webgl2');
    return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  })()`);
  console.log(renderer);
  if (/swiftshader|llvmpipe/i.test(renderer)) throw new Error('Software renderer');
  if (uhd) return require('./capture-uhd.cjs')(wc, file, route, renderer);
  if (route === 'cmp') {
    for (let i = 0; i < 82 * 4; i++) {
      const { phase, elapsed, frame } = await js('roundQA.take(15)');
      if ((phase === 'approach' && elapsed > 13 && elapsed < 16) ||
          (phase === 'victory_depart' && elapsed > 1.6 && elapsed < 5.5)) {
        console.log(phase, frame, elapsed, await js('roundQA.comparePaws()'));
        fs.writeFileSync(file(phase + '-' + frame + '.png'), (await wc.capturePage()).toPNG());
      }
    }
    return;
  }
  // Single film frames, for a quick look: PLAY_DEAD_STILLS=600,1500,3000
  if (process.env.PLAY_DEAD_STILLS) {
    let at = 0;
    for (const n of process.env.PLAY_DEAD_STILLS.split(',').map(Number)) {
      while (at < n) {
        const step = Math.min(240, n - at);
        await js('roundQA.take(' + step + ')');
        at += step;
      }
      await delay(60);
      fs.writeFileSync(file(route + '-' + String(n).padStart(4, '0') + '.png'), (await wc.capturePage()).toPNG());
    }
    return;
  }
  const encoder = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-n',
    '-f', 'rawvideo', '-pixel_format', 'bgra', '-video_size', '1920x1080', '-framerate', '60', '-i', '-',
    ...(clean ? ['-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'h264_videotoolbox', '-profile:v', 'high', '-b:v', '60M', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', file(route + '.mp4')]
      : ['-c:v', 'libx264rgb', '-threads', '3', '-preset', 'ultrafast', '-crf', '0', file(route + '.mkv')])],
    { stdio: ['pipe', 'ignore', 'inherit'] });
  const closed = once(encoder, 'close');
  let state, last, first, hit;
  try {
    if (route === 'bear') {
      // Run the whole game clock, including the mix, before the final sniff.
      for (let i = 0; i < 69; i++) await js('roundQA.take(60)');
    }
    while (!state?.done) {
      state = await js('roundQA.take()');
      const { frame, phase, swipeHit } = state;
      if (frame > 150 * 60) throw new Error('Round did not finish');
      first ??= frame;
      if (swipeHit) hit ??= frame;
      // Read Chromium's composited surface so WebGL, attack canvas and
      // HTML all come from the same held game tick. Never encode a stale tick.
      let pixels;
      for (let retry = 0; retry < 8; retry++) {
        const image = await wc.capturePage();
        if (image.getSize().width !== 1920 || image.getSize().height !== 1080 ||
            !image.getScaleFactors().includes(1)) throw new Error('Need 1920x1080 at scale factor 1');
        pixels = image.toBitmap();
        if (!last?.equals(pixels)) break;
        await delay(16);
      }
      if (last?.equals(pixels)) throw new Error('Stale compositor frame ' + frame);
      last = pixels;
      if (!encoder.stdin.write(pixels)) await once(encoder.stdin, 'drain');
      if (frame % 300 === 0 || frame === first) console.log(route, frame, phase);
      if (proof && frame === 60) break;
    }
  } finally {
    encoder.stdin.end();
    const [code] = await closed;
    if (code !== 0) throw new Error('Encoder failed: ' + code);
  }
  if (proof) return;
  if (route === 'won' ? state.outcome !== 'passed' || state.holds !== 2 || state.stares !== 2
    : state.outcome !== 'failed' || !hit) throw new Error('Unexpected verdict');
  const { pcm, stepsPcm, ...take } = await js('roundQA.finish()');
  if (take.peak >= 1 || !take.peak) throw new Error('Bad audio');
  fs.writeFileSync(file(route + '.pcm'), Buffer.from(pcm, 'base64'));
  fs.writeFileSync(file(route + '.json'), JSON.stringify({ ...take, first, hit, renderer, state }, null, 2));
  console.log(take.phases, take.outcome, take.peak);
};
