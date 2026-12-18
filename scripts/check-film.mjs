// Accept a prefix such as _/shots/take/sim-won. Check the encoded movies,
// not just the inputs. Keep only aggregate measurements after decoding.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const prefix = process.argv[2];
const simulated = path.basename(prefix).startsWith('sim-');
const run = (cmd, args) => execFileSync(cmd, ['-v', 'error', ...args],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();
if (simulated) {
  const { frames, elapsed, maxError, paused, stationary } = JSON.parse(readFileSync(prefix + '.json'));
  assert(Math.abs(elapsed - frames / 60) < 1e-7 && maxError < 1e-7);
  console.log({ frames, elapsed, maxError, paused, stationary });
}

function check(label, width, height, crop) {
  const file = path.resolve(prefix + '-' + label + '.mp4');
  const probe = args => run('ffprobe', args);
  const { streams: [video, audio] } = JSON.parse(probe(['-show_entries',
    'stream=codec_name,profile,width,height,pix_fmt,color_space,r_frame_rate,nb_frames,bit_rate,duration,sample_rate,channels',
    '-of', 'json', file]));
  const peak = Number(probe(['-f', 'lavfi', '-i', 'amovie=' + file + ',astats=metadata=1:reset=0',
    '-show_entries', 'frame_tags=lavfi.astats.Overall.Peak_level', '-of', 'csv=p=0']).split('\n').at(-1));
  console.log(path.basename(file), video.codec_name, video.profile, video.width + 'x' + video.height,
    video.pix_fmt, video.color_space, video.r_frame_rate, 'fps', video.nb_frames, 'frames', video.duration, 's',
    video.bit_rate, 'bit/s |', audio.codec_name, audio.sample_rate, 'Hz', audio.channels, 'ch',
    audio.duration, 's | peak', peak, 'dBFS');
  assert(video.codec_name === 'h264' && video.profile === 'High' && video.width === width &&
    video.height === height && video.r_frame_rate === '60/1');
  assert(audio.codec_name === 'aac' && audio.sample_rate === '48000' && audio.channels === 2 &&
    Math.abs(audio.duration - video.duration) < 0.002 && Number.isFinite(peak) && peak < -1);
  if (width === 3840) assert(video.bit_rate >= 45e6 && video.bit_rate <= 70e6);
  const tmp = mkdtempSync(path.join(tmpdir(), 'pd-'));
  try {
    const badge = path.join(tmp, 'badge.gray');
    const [w, h] = crop;
    const args = ['-threads', '3', '-i', file, '-filter_complex_threads', '2',
      '-filter_complex', '[0:v]split[v][b];[b]crop=' + crop.join(':') + ',format=gray[badge]',
      '-map', '[v]', '-fps_mode', 'passthrough', '-f', 'framemd5', 'pipe:1',
      '-map', '[badge]', '-fps_mode', 'passthrough', '-f', 'rawvideo', badge];
    const lines = run('ffmpeg', args).split('\n');
    assert(lines.includes('#tb 0: 1/60'));
    const records = lines.filter(line => line.startsWith('0,')).map(line => line.split(','));
    const unique = new Set(records.map(record => record.at(-1).trim()));
    const pixels = readFileSync(badge);
    const size = w * h;
    assert.equal(pixels.length, size * records.length);
    let maxChange = 0;
    for (const [i, [, , pts, duration]] of records.entries()) {
      assert.equal(Number(pts), i);
      assert.equal(Number(duration), 1);
      let sum = 0;
      for (let j = 0; j < size; j++) sum += Math.abs(pixels[i * size + j] - pixels[j]);
      maxChange = Math.max(maxChange, sum / size);
    }
    console.log('Unique', unique.size + '/' + records.length, 'PTS 0..' + (records.length - 1),
      'step 1/60, max badge change', maxChange.toFixed(3), '/ 255');
    assert.equal(records.length, Number(video.nb_frames));
    assert.equal(unique.size, records.length);
    if (simulated) {
      assert.equal(records.length, JSON.parse(readFileSync(prefix + '.json')).frames);
      assert(maxChange < 8);
    }
    return records.length;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const frames = check('4k', 3840, 2160, [224, 40, 68, 56]);
assert.equal(check('720p', 1280, 720, [74, 14, 22, 18]), frames);
