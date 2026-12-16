'use strict';

/**
 * Automated 1920x1080 capture, benchmark, and fallback-check driver for
 * `--scene bear-close`. Invoked ONLY when PLAY_DEAD_BEAR_CAPTURE=1.
 *
 * Modes:
 *   - Default: runs bare 1920x1080 FPS benchmark with fur on, captures 3 stills
 *     (front, three-quarter, muzzle-15cm) + 8 s stepped clip (sniffing, blink,
 *     breath steam) into `_/shots/<date-time>-bear-close/`.
 *   - PLAY_DEAD_STILLS_ONLY=1: fast iteration pass (stills + blink check + FPS,
 *     skips 8 s video encoding).
 *   - PLAY_DEAD_FALLBACK_CHECK=1: proves clean startup with the present felt
 *     bear and one-line status message when packed files or key are missing.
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
  const consoleLogs = [];
  const glbRequests = [];

  win.webContents.session.webRequest.onBeforeRequest((details, callback) => {
    if (/\.glb(\?|$)/i.test(details.url)) {
      glbRequests.push(details.url);
    }
    callback({});
  });

  win.webContents.on('console-message', (_e, level, message) => {
    if (level <= 1) consoleLogs.push(message);
    if (level >= 2) console.error(`[renderer:${level}]`, message);
    if (level >= 3) consoleErrors.push(message);
  });

  await new Promise((resolve) => win.webContents.once('did-finish-load', resolve));

  if (fallbackCheck) {
    // Wait until felt bear fallback has booted and rendered frames.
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
      glbRequests,
      consoleErrors,
    }));
    if (state?.activeBearKind !== 'felt') {
      throw new Error(`Expected felt bear fallback, got: ${state?.activeBearKind}`);
    }
    if (!state?.fallbackLine || !/felt bear/i.test(state.fallbackLine)) {
      throw new Error(`Expected one-line felt bear notice, got: ${JSON.stringify(state?.fallbackLine)}`);
    }
    if (glbRequests.length > 0) {
      throw new Error(`Unexpected .glb request: ${glbRequests.join(', ')}`);
    }
    if (consoleErrors.length > 0) {
      throw new Error(`Console errors during fallback: ${consoleErrors.join('; ')}`);
    }
    app.exit(0);
    return;
  }

  // Wait for BearCloseScene to finish loading & decrypting packed files.
  const loadStart = Date.now();
  let loaded = false;
  while (Date.now() - loadStart < 20000) {
    loaded = await win.webContents.executeJavaScript('Boolean(window.__bearCloseControl?.isLoaded())');
    if (loaded) break;
    await sleep(100);
  }
  if (!loaded) {
    const dbg = await win.webContents.executeJavaScript('window.__playDeadDebug?.getState()');
    throw new Error(`BearCloseScene failed to load. Debug state: ${JSON.stringify(dbg)}`);
  }

  const outDirName = process.env.PLAY_DEAD_SHOT_DIR || `${formatTimestamp()}-bear-close`;
  const outDir = path.resolve(__dirname, '..', '_', 'shots', outDirName);
  fs.mkdirSync(outDir, { recursive: true });

  // 1. Bare real-time FPS benchmark at 1920x1080 with fur ON (zero capture calls!)
  await win.webContents.executeJavaScript(`
    window.__bearCloseControl.setSteppedMode(false);
    window.__bearCloseControl.pose({ preset: 'clip', resetClock: true, furEnabled: true });
  `);
  // Warm up shaders/pipelines for 0.8 s before sampling FPS
  await sleep(800);
  await win.webContents.executeJavaScript('window.__bearCloseControl.resetPerf()');
  await sleep(3200);
  const rafPerf = await win.webContents.executeJavaScript('window.__bearCloseControl.getPerf()');

  // Also measure exact GPU-completed frame time via WebGL finish() over 90 frames at 1920x1080!
  const gpuPerf = await win.webContents.executeJavaScript(`
    (() => {
      window.__bearCloseControl.setSteppedMode(true);
      const canvas = document.getElementById('stage-canvas');
      const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
      // 10 warm-up frames
      for (let i = 0; i < 10; i++) {
        window.__bearCloseControl.stepFixed(1 / 60);
        gl.finish();
      }
      const times = [];
      for (let i = 0; i < 90; i++) {
        const t0 = performance.now();
        window.__bearCloseControl.stepFixed(1 / 60);
        gl.finish();
        times.push(performance.now() - t0);
      }
      const sum = times.reduce((a, b) => a + b, 0);
      const meanMs = sum / times.length;
      const sorted = [...times].sort((a, b) => a - b);
      const worstMs = sorted[sorted.length - 1];
      const p99Ms = sorted[Math.floor(sorted.length * 0.99)];
      return {
        frames: times.length,
        avgFps: Math.round((1000 / meanMs) * 10) / 10,
        meanFrameMs: Math.round(meanMs * 100) / 100,
        p99FrameMs: Math.round(p99Ms * 100) / 100,
        worstFrameMs: Math.round(worstMs * 100) / 100,
        top5Ms: sorted.slice(-5).map((v) => Math.round(v * 100) / 100),
        drawingBuffer: { width: canvas.width, height: canvas.height },
      };
    })()
  `);
  // Measure exact unblocked 1920x1080 4x-MSAA GPU+CPU frame times (fur ON, gl.finish every frame!)
  const offscreenGpuPerf = await win.webContents.executeJavaScript(
    'window.__bearCloseControl.benchmark1080p(150)',
  );
  console.log('[bear-capture] rAF perf:', JSON.stringify(rafPerf));
  console.log('[bear-capture] GPU-finish 1920x1080 (swapchain) perf:', JSON.stringify(gpuPerf));
  console.log('[bear-capture] GPU-finish 1920x1080 (4x MSAA unblocked) perf:', JSON.stringify(offscreenGpuPerf));

  // 2. Capture the 3 required 1920x1080 stills on the stepped clock!
  const stillSpecs = [
    {
      file: '01-front.png',
      pose: { preset: 'front', clip: 'sniffing', clipTime: 0.42, blink: 0, furEnabled: true, resetClock: true, seedSteam: true },
    },
    {
      file: '02-three-quarter.png',
      pose: { preset: 'three-quarter', clip: 'sniffing-x-5', clipTime: 0.65, blink: 0, furEnabled: true, resetClock: true, seedSteam: true },
    },
    {
      file: '03-muzzle-15cm.png',
      pose: { preset: 'muzzle-15cm', clip: 'sniffing', clipTime: 0.48, blink: 0, furEnabled: true, resetClock: true, seedSteam: true },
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
    console.log(`[bear-capture] saved ${fullPath} (${info.drawingBuffer.width}x${info.drawingBuffer.height}, nose=${info.metrics?.noseDistanceCm}cm, eyes=${info.metrics?.eyeDistanceCm}cm)`);
  }

  // Also capture a quick blink-closed inspection still in scratch/temp or outDir if stillsOnly
  if (stillsOnly) {
    const blinkInfo = await win.webContents.executeJavaScript(
      `window.__bearCloseControl.pose(${JSON.stringify({ preset: 'front', clip: 'sniffing', clipTime: 0.42, blink: 1.0, furEnabled: true, resetClock: true, seedSteam: true })})`,
    );
    const blinkPng = await readCanvasPng(win);
    const blinkPath = path.join(outDir, '_debug-blink-closed.png');
    fs.writeFileSync(blinkPath, blinkPng);
    console.log(`[bear-capture] saved ${blinkPath} (blink=${blinkInfo.metrics?.blinkAmount})`);
  }

  let clipOut = null;
  if (!stillsOnly) {
    // 3. Capture 8.0-second 1920x1080 stepped clip (30 fps = 240 frames) showing sniffing, blink, and sunlit breath steam!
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
        clip: 'sniffing-x-5',
        furEnabled: true,
        resetClock: true
      });
    `);

    let maxBlinkSeen = 0;
    for (let f = 0; f < TOTAL_FRAMES; f += 1) {
      const info = await win.webContents.executeJavaScript(
        `window.__bearCloseControl.stepFixed(${STEP_DT})`,
      );
      if (info?.metrics?.blinkAmount > maxBlinkSeen) {
        maxBlinkSeen = info.metrics.blinkAmount;
      }
      const jpg = await readCanvasJpeg(win, 0.94);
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
        '-movflags',
        '+faststart',
        clipOut,
      ],
      { stdio: 'pipe' },
    );
    fs.rmSync(framesDir, { recursive: true, force: true });
    console.log(`[bear-capture] saved ${clipOut} (${TOTAL_FRAMES} frames @ ${FPS}fps = ${DURATION_SEC}s, maxBlink=${maxBlinkSeen})`);
  }

  const summary = {
    outDir,
    rafPerf,
    gpuPerf,
    shotMetrics,
    clipOut,
    glbRequests,
    consoleErrors,
  };
  fs.writeFileSync(path.join(outDir, 'metrics.json'), JSON.stringify(summary, null, 2));

  if (glbRequests.length > 0) {
    throw new Error(`Forbidden .glb request occurred: ${glbRequests.join(', ')}`);
  }
  if (consoleErrors.length > 0) {
    throw new Error(`Console errors occurred: ${consoleErrors.join('; ')}`);
  }

  app.exit(0);
};
