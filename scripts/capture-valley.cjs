'use strict';

/**
 * Automated 1920x1080 capture & visible-window FPS benchmark driver for
 * `--scene valley`. Invoked ONLY when PLAY_DEAD_VALLEY_CAPTURE=1.
 *
 * Delivers into `_/shots/<date-time>-valley/`:
 *   - 01-wide.png      (along the snowy mountain river)
 *   - 02-down.png      (3 m over the snow clearing where the body lies)
 *   - 03-lying.png     (player's eyes looking up into spruces and golden sky)
 *   - valley-wide-to-down-8s.mp4  (8 s silent bt709 H.264 sweep from wide to down)
 *   - metrics.json     (visible-window FPS, p99/worst frame ms, draw calls, tris)
 *
 * Options:
 *   - PLAY_DEAD_STILLS_ONLY=1: fast still iteration (skips 8 s video render)
 *   - PLAY_DEAD_PREVIEW=1:     skip the 8 s real-time FPS timing pass
 *   - PLAY_DEAD_SHOT_DIR=...:  override output folder name under _/shots/
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '-',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

async function readCanvasPng(win) {
  const dataUrl = await win.webContents.executeJavaScript(`
    (() => {
      const c = document.getElementById('stage-canvas');
      return c.toDataURL('image/png');
    })()
  `);
  return Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64');
}

async function readCanvasJpeg(win, quality = 0.96) {
  const dataUrl = await win.webContents.executeJavaScript(`
    (() => {
      const c = document.getElementById('stage-canvas');
      return c.toDataURL('image/jpeg', ${quality});
    })()
  `);
  return Buffer.from(dataUrl.replace(/^data:image\/jpeg;base64,/, ''), 'base64');
}

module.exports = async function runValleyCapture(win, app) {
  const stillsOnly = process.env.PLAY_DEAD_STILLS_ONLY === '1';
  const preview = process.env.PLAY_DEAD_PREVIEW === '1';

  const consoleErrors = [];
  const forbiddenRequests = [];

  win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const u = details.url;
    if (
      /\/animals\/|a\d+\.bin|index\.bin|assets\/licensed|\.key(\?|$)/i.test(u) ||
      (/\.(glb|fbx|blend)(\?|$)/i.test(u) && !/\/assets\/own\/[a-z0-9._-]+\.glb(\?|$)/i.test(u))
    ) {
      forbiddenRequests.push(u);
    }
    callback({});
  });

  win.webContents.on('console-message', ({ level, message }) => {
    if (level === 'warning' || level === 'error') console.error(`[renderer:${level}]`, message);
    if (level === 'error') consoleErrors.push(message);
  });

  await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));

  const loadStart = Date.now();
  let loaded = false;
  while (Date.now() - loadStart < 30000) {
    loaded = await win.webContents.executeJavaScript('Boolean(window.__valleyControl?.isLoaded())');
    if (loaded) break;
    await sleep(150);
  }
  if (!loaded) {
    const dbg = await win.webContents.executeJavaScript('window.__playDeadDebug?.getState()');
    throw new Error(`ValleyScene failed to load. Debug state: ${JSON.stringify(dbg)}`);
  }

  const outDirName = process.env.PLAY_DEAD_SHOT_DIR || `${formatTimestamp()}-valley`;
  const outDir = path.resolve(__dirname, '..', '_', 'shots', outDirName);
  fs.mkdirSync(outDir, { recursive: true });

  // 1. Bare real-time FPS benchmark in the visible 1920x1080 window (zero capture calls)
  let rafPerf = null;
  if (!preview) {
    if (!win.isVisible()) {
      throw new Error('Frame timing requires a visible Electron window.');
    }
    await win.webContents.executeJavaScript(`
      window.__valleyControl.setSteppedMode(false);
      window.__valleyControl.setView({ view: 'fly', resetClock: true, flyProgress: 0 });
    `);
    await sleep(1200);
    await win.webContents.executeJavaScript(`
      window.__valleyControl.setView({ view: 'fly', resetClock: true, flyProgress: 0 });
      window.__valleyControl.resetPerf();
    `);
    await sleep(6500);
    rafPerf = await win.webContents.executeJavaScript('window.__valleyControl.getPerf()');
    if (rafPerf.visibility !== 'visible' || rafPerf.drawingBuffer.join('x') !== '1920x1080') {
      throw new Error(`Frame timing needs a visible 1920x1080 drawing buffer, got ${JSON.stringify(rafPerf)}`);
    }
    console.log('[valley-capture] rAF perf:', JSON.stringify(rafPerf));
  }

  await win.webContents.executeJavaScript('window.__valleyControl.setSteppedMode(true)');

  // 2. Capture the 3 required 1920x1080 stills on a deterministic stepped clock
  const stillSpecs = [
    { file: '01-wide.png', opts: { view: 'wide', resetClock: true, time: 1.5 } },
    { file: '02-down.png', opts: { view: 'down', resetClock: true, time: 3.0 } },
    { file: '03-lying.png', opts: { view: 'lying', resetClock: true, time: 4.5 } },
  ];

  const shotMetrics = {};
  for (const spec of stillSpecs) {
    const info = await win.webContents.executeJavaScript(
      `window.__valleyControl.setView(${JSON.stringify(spec.opts)})`,
    );
    const png = await readCanvasPng(win);
    const fullPath = path.join(outDir, spec.file);
    fs.writeFileSync(fullPath, png);
    shotMetrics[spec.file] = info;
    console.log(
      `[valley-capture] saved ${fullPath} (${info.drawingBuffer.width}x${info.drawingBuffer.height}, trees=${info.treeSource}/${info.treeCounts?.total}, calls=${info.rendererInfo?.calls}, tris=${info.rendererInfo?.triangles})`,
    );
  }

  // 3. Record 8-second stepped clip from `wide` to `down`
  let clipOut = null;
  let clipMetrics = null;
  if (!stillsOnly) {
    const framesDir = path.join(outDir, '_frames-tmp');
    fs.rmSync(framesDir, { recursive: true, force: true });
    fs.mkdirSync(framesDir, { recursive: true });

    const FPS = 30;
    const DURATION_SEC = 8;
    const TOTAL_FRAMES = FPS * DURATION_SEC;
    const STEP_DT = 1 / FPS;

    await win.webContents.executeJavaScript(`
      window.__valleyControl.setSteppedMode(true);
      window.__valleyControl.setView({ view: 'fly', resetClock: true, flyProgress: 0 });
    `);

    for (let f = 0; f < TOTAL_FRAMES; f += 1) {
      if (f > 0) {
        await win.webContents.executeJavaScript(`window.__valleyControl.stepFixed(${STEP_DT})`);
      }
      const jpg = await readCanvasJpeg(win, 0.96);
      fs.writeFileSync(path.join(framesDir, `frame-${String(f).padStart(4, '0')}.jpg`), jpg);
    }

    clipOut = path.join(outDir, 'valley-wide-to-down-8s.mp4');
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-framerate',
        String(FPS),
        '-i',
        path.join(framesDir, 'frame-%04d.jpg'),
        '-vf',
        'scale=in_range=full:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709',
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-crf',
        '17',
        '-pix_fmt',
        'yuv420p',
        '-color_primaries',
        'bt709',
        '-color_trc',
        'bt709',
        '-colorspace',
        'bt709',
        '-an',
        '-movflags',
        '+faststart',
        clipOut,
      ],
      { stdio: 'pipe' },
    );
    fs.rmSync(framesDir, { recursive: true, force: true });
    clipMetrics = { frames: TOTAL_FRAMES, fps: FPS, durationSec: DURATION_SEC };
    console.log(`[valley-capture] saved ${clipOut} (${TOTAL_FRAMES} frames @ ${FPS}fps = ${DURATION_SEC}s)`);
  }

  const summary = {
    outDir,
    rafPerf,
    shotMetrics,
    clipOut,
    clipMetrics,
    forbiddenRequests,
    consoleErrors,
  };
  fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(summary, null, 2));

  if (forbiddenRequests.length > 0) {
    throw new Error(`Forbidden asset request occurred: ${forbiddenRequests.join(', ')}`);
  }
  if (consoleErrors.length > 0) {
    throw new Error(`Console errors occurred: ${consoleErrors.join('; ')}`);
  }

  app.exit(0);
};
