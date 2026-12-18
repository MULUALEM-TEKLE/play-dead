'use strict';
// One continuous 60 Hz take. The only temporary movie is the silent H.264
// stream, muxed unchanged once the game's offline stereo master is ready.
const fs = require('node:fs');
const { once } = require('node:events');
const { spawn, execFileSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function film(wc, file, route, renderer) {
  const js = code => wc.executeJavaScript(code);
  const dimensions = await js(`(() => {
    const c = document.getElementById('stage-canvas'), r = c.getBoundingClientRect();
    return [c.width, c.height, r.width, r.height, devicePixelRatio];
  })()`);
  console.log('Canvas, display and scale', dimensions);
  if (dimensions.join() !== '3840,2160,3840,2160,1') throw new Error('Need native UHD');
  const name = route === 'replay' ? 'session' : 'sim-' + route;
  const video = file(name + '.silent.mp4');
  const master = file(name + '-4k.mp4');
  const small = file(name + '-720p.mp4');
  if ([video, master, small].some(f => fs.existsSync(f))) throw new Error('Choose a fresh output directory');
  const tags = ['-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709'];
  const codec = ['-c:v','h264_videotoolbox','-profile:v','high','-g','120'];
  const encoder = spawn('ffmpeg', ['-hide_banner','-v','error','-nostdin','-n',
    '-f','rawvideo','-pixel_format','bgra','-video_size','3840x2160','-framerate','60','-i','pipe:0',
    '-filter_threads','3','-vf','scale=out_color_matrix=bt709:out_range=tv,format=nv12',
    ...codec,'-level:v','5.2','-b:v','58M','-constant_bit_rate','1',...tags,video],
    {stdio:['pipe','ignore','inherit']});
  const closed = once(encoder,'close');
  let pipeError;
  encoder.stdin.on('error', err => { pipeError = err; });
  let state, last, paused = 0, stationary = 0, maxError = 0, hit = false;
  try {
    for (let n = 1; n <= 60 * 600; n++) {
      const prev = state;
      state = await js('roundQA.take()');
      const error = Math.abs(state.clock - n / 60);
      maxError = Math.max(maxError, error);
      const delta = state.roundElapsed - (prev?.roundElapsed ?? 0);
      if (state.frame !== n || error > 1e-7 || (Math.abs(delta) > 1e-8 && Math.abs(delta - 1/60) > 1e-8))
        throw new Error('Unexpected clock step at frame ' + n + ', drift ' + error + ', delta ' + delta);
      if (Math.abs(delta) < 1e-8) stationary++;
      if (state.paused) paused++;
      if (state.swipeHit) hit = true;
      let pixels;
      for (let retry = 0; retry < 10; retry++) {
        pixels = (await wc.capturePage()).toBitmap();
        if (pixels.length !== 3840 * 2160 * 4) throw new Error('Wrong physical dimensions');
        if (!last?.equals(pixels)) break;
        await delay(16);
      }
      if (last?.equals(pixels)) throw new Error('Stale compositor frame ' + n);
      last = pixels;
      if (pipeError) throw pipeError;
      if (!encoder.stdin.write(pixels)) await once(encoder.stdin,'drain');
      if (n === 1 || n % 300 === 0) console.log(name, n);
      if (state.done || (route === 'proof' && n === 90)) break;
    }
  } finally {
    encoder.stdin.end();
    const [code] = await closed;
    if (code !== 0 || pipeError) throw new Error('Video encoder failed');
  }
  if (route === 'proof') return;
  const causes = { breath: 'breathed', pulse: 'heart', smile: 'smiled', blink: 'blinked' };
  if (!state.done || (causes[route] && (!state.cause.includes(causes[route]) || state.outcome !== 'failed')) ||
      (route === 'won' && (state.outcome !== 'passed' || state.holds !== 2 || state.stares !== 2)) ||
      (route === 'weak' && (paused !== 180 || state.holds !== 1 || state.outcome)) ||
      (['breath','smile','pulse'].includes(route) && !hit)) throw new Error('Unexpected take outcome');
  const { pcm, peak, phases, seed } = await js('roundQA.finish()');
  if (!peak || peak >= 1) throw new Error('Invalid sound mix');
  const audio = Buffer.from(pcm,'base64').subarray(0,state.frame * 800 * 4);
  if (audio.length !== state.frame * 800 * 4) throw new Error('Missing sound samples');
  execFileSync('ffmpeg', ['-v','error','-n','-i',video,'-f','s16le','-ar','48000','-ac','2','-i','pipe:0',
    '-map','0:v','-map','1:a','-c:v','copy','-c:a','aac','-b:a','256k','-movflags','+faststart',master],
    {input:audio,stdio:['pipe','ignore','inherit']});
  execFileSync('ffmpeg', ['-v','error','-n','-threads','3','-i',master,'-filter_threads','2',
    '-vf','scale=1280:720:flags=lanczos,format=nv12',...codec,'-b:v','9M',...tags,
    '-c:a','copy','-movflags','+faststart',small],{stdio:'inherit'});
  fs.unlinkSync(video);
  if (route !== 'replay') fs.writeFileSync(file(name + '.json'),JSON.stringify({
    seed, renderer, dimensions, frames:state.frame, elapsed:state.clock, maxError, stationary, paused,
    outcome:state.outcome, cause:state.cause, phases,
  }, null, 2));
  console.log('Complete', name, state.frame);
};
