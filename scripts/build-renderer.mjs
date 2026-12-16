import * as esbuild from 'esbuild';

await esbuild.build({
  entryPoints: ['src/renderer/app.mjs'],
  bundle: true,
  define: { __ROUND_CAPTURE__: JSON.stringify(process.env.PLAY_DEAD_ROUND_CAPTURE === '1') },
  outfile: 'dist/renderer.bundle.js',
  platform: 'browser',
  format: 'esm',
  sourcemap: true,
  logLevel: 'warning',
});
