import * as esbuild from 'esbuild';
import path from 'node:path';

await esbuild.build({
  absWorkingDir: path.resolve(import.meta.dirname, '..'),
  entryPoints: ['src/renderer/app.mjs'],
  bundle: true,
  define: { __ROUND_CAPTURE__: JSON.stringify(process.env.PLAY_DEAD_ROUND_CAPTURE === '1') },
  outfile: 'dist/renderer.bundle.js',
  platform: 'browser',
  format: 'esm',
  sourcemap: true,
  logLevel: 'warning',
});
