import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as esbuild from 'esbuild';

/**
 * Read the packed-animal decryption key strictly at build time (never from
 * committed source files, never logged, never written back into the repo).
 *
 * Resolution order:
 *   1. PLAY_DEAD_NO_ANIMAL_KEY=1 -> empty string (tests felt-bear fallback)
 *   2. process.env.ANIMAL_KEY
 *   3. process.env.ANIMAL_KEY_FILE or ~/.play-dead/animals.key (if present)
 *   4. empty string (app starts with felt bear and says so in one line)
 */
function resolveBuildAnimalKey() {
  if (process.env.PLAY_DEAD_NO_ANIMAL_KEY === '1') {
    return '';
  }
  const fromEnv = (process.env.ANIMAL_KEY || '').trim();
  if (fromEnv) {
    return fromEnv;
  }
  const keyFile = process.env.ANIMAL_KEY_FILE || path.join(os.homedir(), '.play-dead', 'animals.key');
  try {
    if (keyFile && fs.existsSync(keyFile)) {
      return fs.readFileSync(keyFile, 'utf8').trim();
    }
  } catch {
    // Missing or unreadable key file -> clean fallback to felt bear.
  }
  return '';
}

const animalKey = resolveBuildAnimalKey();

await esbuild.build({
  entryPoints: ['src/renderer/app.mjs'],
  bundle: true,
  outfile: 'dist/renderer.bundle.js',
  platform: 'browser',
  format: 'esm',
  sourcemap: true,
  define: {
    __ANIMAL_KEY__: JSON.stringify(animalKey),
  },
  logLevel: 'warning',
});
