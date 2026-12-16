import * as esbuild from 'esbuild';

await esbuild.build({
  entryPoints: ['src/renderer/app.mjs'],
  bundle: true,
  outfile: 'dist/renderer.bundle.js',
  platform: 'browser',
  format: 'esm',
  sourcemap: true,
  logLevel: 'warning',
});
