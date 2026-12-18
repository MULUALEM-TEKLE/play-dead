// pnpm exec node scripts/edit-demo.mjs _/takes _/shots/<stamp>-demo-sim
// The two source recordings are private. Keep them and the edit under _/.
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const [input, output] = process.argv.slice(2);
if (![input, output].every(dir => dir && resolve(dir).startsWith(resolve('_') + sep))) {
  throw new Error('Pass the source and delivery directories under _/');
}
mkdirSync(output, { recursive: true });
for (const route of ['won', 'bear']) {
  const take = JSON.parse(readFileSync(join(input, route + '.json')));
  const { first, frame, fps, phases, outcome } = take;
  const won = route === 'won';
  if (fps !== 60 || outcome !== (won ? 'passed' : 'failed')) throw new Error('Unexpected take');
  // Half-open game frame ranges. Keep both holds, the pulse check, the
  // entire walk-off, both stares and all the wingbeats at original speed.
  const at = Object.fromEntries(phases.map(p => [p.phase, Math.round(p.at * fps)]));
  const ranges = won ? [
    [0, at.valley],                                       // consent and Start Check
    [at.approach + 135, at.approach + 429],              // look up, reveal
    [at.approach + 735, at.approach + 982],              // snowy approach
    [at.approach + 1210, at.breathe_pause_1 + 125],      // first hold and release
    [at.chest_listen_warn, at.land + 169],               // through eagle touchdown
    [at.land + 598, at.blink_break + 106],               // first inspection
    [at.blink_break + 495, at.fly + 105],                // other eye
    [at.fly + 300, frame],                               // takeoff and card
  ] : [[first - 1, frame]];
  const samples = 48000 / fps;
  let count = 0;
  const select = ranges.map(([start, end], i) => {
    if (!(start >= first - 1 && end > start && end <= frame && (!i || start >= ranges[i-1][1])))
      throw new Error('Invalid frame range');
    console.log(route, 'output', count, 'source', start, end);
    count += end - start;
    return `between(n,${start-first+1},${end-first})`;
  }).join('+');
  // Dissolve just the sound at each cut. 40 ms of handles on either
  // side keeps the first sample of each picture on the original clock.
  const graph = [`[0:v]select='${select}',settb=1/60,setpts=N,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[v]`];
  const pad = 1920;
  if (won) graph.push('[1:a]asplit=' + ranges.length + ranges.map((_, i) => '[r' + i + ']').join(''));
  ranges.forEach(([start, end], i) => {
    const from = start * samples - (i ? pad : 0);
    const until = end * samples + (i + 1 < ranges.length ? pad : 0);
    graph.push(`[${won ? 'r' + i : '1:a'}]atrim=start_sample=${from}:end_sample=${until},asetpts=PTS-STARTPTS[a${i}]`);
    if (i) graph.push(`[${i === 1 ? 'a0' : 'x' + (i - 1)}][a${i}]acrossfade=ns=${pad * 2}:c1=qsin:c2=qsin[x${i}]`);
  });
  graph.push(`[${won ? 'x' + (ranges.length - 1) : 'a0'}]afade=t=in:d=0.12,afade=t=out:st=${count/fps-0.38}:d=0.38[a]`);
  const name = won ? 'demo-sim.mp4' : 'demo-sim-fail.mp4';
  console.log(name, count, count / fps);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-n',
    '-threads', '3', '-i', join(input, route + '.mkv'),
    '-f', 's16le', '-ar', '48000', '-ac', '2', '-i', join(input, route + '.pcm'),
    '-filter_complex_threads', '3', '-filter_complex', graph.join(';'), '-map', '[v]', '-map', '[a]',
    '-fps_mode', 'passthrough', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-c:v', 'libx264', '-threads', '5', '-preset', 'fast', '-crf', '16',
    '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', join(output, name)], { stdio: 'inherit' });
}
