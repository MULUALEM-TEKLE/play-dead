'use strict';

/**
 * Automated 1920x1080 capture, benchmark, and fallback-check driver for
 * `--scene bear-close`. Invoked ONLY when PLAY_DEAD_BEAR_CAPTURE=1.
 *
 * Modes:
 *   - Default: runs bare 1920x1080 FPS benchmark with fur on, captures 3 stills
 *     (front, three-quarter, muzzle-15cm) + 8 s stepped clip (head movement,
 *     breath steam; sniffing & blink when supported by the rig) into
 *     `_/shots/<date-time>-bear-close-2/`.
 *   - PLAY_DEAD_STILLS_ONLY=1: fast iteration pass (stills + FPS, skips video).
 *   - PLAY_DEAD_PREVIEW=1: skip the window timing pass for rapid previews.
 *   - PLAY_DEAD_PROFILE=1: compare visible frame times with and without fur.
 *   - PLAY_DEAD_FALLBACK_CHECK=1: proves clean startup with the old felt bear
 *     and one-line status message when assets/own/bear.glb is missing.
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
  const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
  return Buffer.from(base64, 'base64');
}

async function readCanvasJpeg(win, quality = 0.94) {
  const dataUrl = await win.webContents.executeJavaScript(`
    (() => {
      const c = document.getElementById('stage-canvas');
      return c.toDataURL('image/jpeg', ${quality});
    })()
  `);
  const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  return Buffer.from(base64, 'base64');
}

module.exports = async function runBearCapture(win, app) {
  const fallbackCheck = process.env.PLAY_DEAD_FALLBACK_CHECK === '1';
  const stillsOnly = process.env.PLAY_DEAD_STILLS_ONLY === '1';

  const consoleErrors = [];
  const forbiddenRequests = [];

  win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    const u = details.url;
    // Refuse any legacy packed/licensed requests or unexpected raw models outside assets/own/bear.glb
    if (
      /\/animals\/|a\d+\.bin|index\.bin|assets\/licensed|\.key(\?|$)/i.test(u) ||
      (/\.(glb|fbx|blend)(\?|$)/i.test(u) && !/\/assets\/own\/bear\.glb(\?|$)/.test(u))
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

  if (fallbackCheck) {
    const start = Date.now();
    let state = null;
    while (Date.now() - start < 10000) {
      state = await win.webContents.executeJavaScript('window.__playDeadDebug?.getState()');
      if (state && state.frameCount >= 10) break;
      await sleep(100);
    }
    console.log('[fallback-check] state:', JSON.stringify({
      sceneMode: state?.sceneMode,
      activeBearKind: state?.activeBearKind,
      fallbackLine: state?.fallbackLine,
      frameCount: state?.frameCount,
      forbiddenRequests,
      consoleErrors,
    }));
    if (state?.activeBearKind !== 'felt') {
      throw new Error(`Expected felt bear fallback, got: ${state?.activeBearKind}`);
    }
    if (!state?.fallbackLine || !/felt bear/i.test(state.fallbackLine)) {
      throw new Error(`Expected one-line felt bear notice, got: ${JSON.stringify(state?.fallbackLine)}`);
    }
    if (forbiddenRequests.length > 0) {
      throw new Error(`Forbidden asset request: ${forbiddenRequests.join(', ')}`);
    }
    if (consoleErrors.length > 0) {
      throw new Error(`Console errors during fallback: ${consoleErrors.join('; ')}`);
    }
    app.exit(0);
    return;
  }

  // Wait for BearCloseScene to finish loading assets/own/bear.glb & growing fur
  const loadStart = Date.now();
  let loaded = false;
  while (Date.now() - loadStart < 30000) {
    loaded = await win.webContents.executeJavaScript('Boolean(window.__bearCloseControl?.isLoaded())');
    if (loaded) break;
    await sleep(150);
  }
  if (!loaded) {
    const dbg = await win.webContents.executeJavaScript('window.__playDeadDebug?.getState()');
    throw new Error(`BearCloseScene failed to load. Debug state: ${JSON.stringify(dbg)}`);
  }

  const outDirName = process.env.PLAY_DEAD_SHOT_DIR || `${formatTimestamp()}-bear-close-2`;
  const outDir = path.resolve(__dirname, '..', '_', 'shots', outDirName);
  fs.mkdirSync(outDir, { recursive: true });

  // 1. Bare real-time FPS benchmark at 1920x1080 with fur ON (zero capture calls)
  await win.webContents.executeJavaScript(`
    window.__bearCloseControl.setSteppedMode(false);
    window.__bearCloseControl.pose({ preset: 'clip', resetClock: true, furEnabled: true });
  `);
  let rafPerf = null;
  if (process.env.PLAY_DEAD_PREVIEW !== '1') {
    if (!win.isVisible()) throw new Error('Frame timing requires a visible browser window.');
    if (process.env.PLAY_DEAD_PROFILE === '1') {
      for (const furEnabled of [false, true]) {
        await win.webContents.executeJavaScript(
          `window.__bearCloseControl.pose({ preset:'clip', resetClock:true, furEnabled: ${furEnabled} })`,
        );
        await sleep(1200);
        await win.webContents.executeJavaScript('window.__bearCloseControl.resetPerf()');
        await sleep(4000);
        const sample = await win.webContents.executeJavaScript('window.__bearCloseControl.getPerf()');
        console.log('[bear-profile]', JSON.stringify({ furEnabled, sample }));
      }
      app.exit(0);
      return;
    }
    await sleep(1800);
    await win.webContents.executeJavaScript('window.__bearCloseControl.resetPerf()');
    await sleep(8200);
    rafPerf = await win.webContents.executeJavaScript('window.__bearCloseControl.getPerf()');
    if (rafPerf.visibility !== 'visible' || rafPerf.drawingBuffer.join('x') !== '1920x1080') {
      throw new Error('Frame timing needs a visible 1920x1080 drawing buffer.');
    }
    console.log('[bear-capture] rAF perf:', JSON.stringify(rafPerf));
  }
  await win.webContents.executeJavaScript('window.__bearCloseControl.setSteppedMode(true)');

  // 2. Capture the 3 required 1920x1080 stills on the stepped clock
  const stillSpecs = [
    {
      file: '01-front.png',
      pose: { preset: 'front', clipTime: 1.13, blink: 0, furEnabled: true, resetClock: true },
    },
    {
      file: '02-three-quarter.png',
      pose: { preset: 'three-quarter', clipTime: 2.72, blink: 0, furEnabled: true, resetClock: true },
    },
    {
      file: '03-muzzle-15cm.png',
      pose: { preset: 'muzzle-15cm', clipTime: 0.48, blink: 0, furEnabled: true, resetClock: true },
    },
  ];

  const shotMetrics = {};
  for (const spec of stillSpecs) {
    const info = await win.webContents.executeJavaScript(
      `window.__bearCloseControl.pose(${JSON.stringify(spec.pose)})`,
    );
    const png = await readCanvasPng(win);
    const fullPath = path.join(outDir, spec.file);
    fs.writeFileSync(fullPath, png);
    shotMetrics[spec.file] = info;
    console.log(
      `[bear-capture] saved ${fullPath} (${info.drawingBuffer.width}x${info.drawingBuffer.height}, rig=${info.rigId}, nose=${info.metrics?.noseDistanceCm}cm, eyes=${info.metrics?.eyeDistanceCm}cm, furTris=${info.furStats?.totalTriangles})`,
    );
  }

  // In stills-only mode, also capture a closed-blink verification shot if the rig has real lids
  if (stillsOnly && shotMetrics['01-front.png']?.capabilities?.hasLids) {
    const blinkInfo = await win.webContents.executeJavaScript(
      `window.__bearCloseControl.pose(${JSON.stringify({ preset: 'front', clipTime: 0.42, blink: 1.0, furEnabled: true, resetClock: true })})`,
    );
    const blinkPng = await readCanvasPng(win);
    const blinkPath = path.join(outDir, '_debug-blink-closed.png');
    fs.writeFileSync(blinkPath, blinkPng);
    console.log(`[bear-capture] saved ${blinkPath} (blink=${blinkInfo.metrics?.blinkAmount})`);
  }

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
      window.__bearCloseControl.setSteppedMode(true);
      window.__bearCloseControl.pose({
        preset: 'clip',
        furEnabled: true,
        resetClock: true
      });
    `);

    let maxBlinkSeen = 0;
    let blinkCount = 0;
    let closed = false;
    for (let f = 0; f < TOTAL_FRAMES; f += 1) {
      const info = await win.webContents.executeJavaScript(
        `window.__bearCloseControl.stepFixed(${STEP_DT})`,
      );
      if (info?.metrics?.blinkAmount > maxBlinkSeen) {
        maxBlinkSeen = info.metrics.blinkAmount;
      }
      const isClosed = info?.metrics?.blinkAmount >= 0.95;
      if (isClosed && !closed) blinkCount++;
      closed = isClosed;
      const jpg = await readCanvasJpeg(win, 0.97);
      fs.writeFileSync(path.join(framesDir, `frame-${String(f).padStart(4, '0')}.jpg`), jpg);
    }

    clipOut = path.join(outDir, 'bear-close-8s.mp4');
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
        '16',
        '-pix_fmt',
        'yuv420p',
        '-color_primaries',
        'bt709',
        '-color_trc',
        'bt709',
        '-colorspace',
        'bt709',
        '-movflags',
        '+faststart',
        clipOut,
      ],
      { stdio: 'pipe' },
    );
    fs.rmSync(framesDir, { recursive: true, force: true });
    clipMetrics = { frames: TOTAL_FRAMES, fps: FPS, blinkCount, maxBlinkSeen };
    console.log(`[bear-capture] saved ${clipOut} (${TOTAL_FRAMES} frames @ ${FPS}fps = ${DURATION_SEC}s, maxBlink=${maxBlinkSeen})`);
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
