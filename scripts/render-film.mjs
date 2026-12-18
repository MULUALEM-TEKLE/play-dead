import { spawnSync, execFileSync } from 'node:child_process';
import { loadavg } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const simulated = ['won', 'breath', 'pulse', 'smile', 'weak', 'blink'];

export async function renderFilm(route, folder, recordingName) {
  if (!(simulated.includes(route) || (route === 'replay' && recordingName)))
    throw new Error('Unknown film');
  if (loadavg()[0] >= 12) console.log('Waiting for the one-minute load to fall below 12.');
  while (loadavg()[0] >= 12) await delay(5000);
  execFileSync('uptime', [], { stdio: 'inherit' });
  const result = spawnSync('pnpm', ['run', 'start:muted', '--force-simulated', '--hidden',
    '--scene', 'bear-round', '--width', '3840', '--height', '2160', '--force-device-scale-factor=1'], {
    stdio: 'inherit', env: {
      ...process.env, PLAY_DEAD_NO_KEYCHAIN: '1', PLAY_DEAD_ROUND_CAPTURE: '1', PLAY_DEAD_TUNE: '0',
      PLAY_DEAD_UHD: '1', PLAY_DEAD_DEMO: route, PLAY_DEAD_SESSION: recordingName ?? '',
      PLAY_DEAD_SHOT_DIR: folder,
    },
  });
  if (result.status !== 0) throw new Error('Film capture failed');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , folder, ...routes] = process.argv;
  if (!folder) throw new Error('Specify a fresh output directory');
  for (const route of routes.length ? routes : simulated) await renderFilm(route, folder);
}
