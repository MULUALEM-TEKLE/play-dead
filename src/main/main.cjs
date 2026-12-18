'use strict';

/**
 * Electron main process for Play Dead.
 *
 * - Reads `presage-api-key` from macOS Keychain ONCE at startup (never prints,
 *   writes, commits, or sends it to the renderer).
 * - Serves the app folder and our own local bear (`assets/own/bear.glb`)
 *   through Electron's `protocol.handle` (`playdead://app/...`) so renderer
 *   `fetch` never relies on `file://` and never serves licensed models,
 *   packed `.bin` files, `.fbx`/`.blend`, or `.key` files.
 * - Starts with the camera OFF by default.
 * - Turns SmartSpectra SDK telemetry OFF (`enableTelemetry: false`).
 * - Supports `--mute-audio`, `--force-simulated`, `--tune`, and `--scene <name>`.
 */

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain, protocol, systemPreferences } = require('electron');
const { readPresageApiKeyFromKeychain } = require('./keychain.cjs');
const { MainSdkBridge } = require('./sdk-bridge.cjs');
const { TuneLogger } = require('./tune-logger.cjs');

const APP_ROOT = path.resolve(__dirname, '..', '..');

const argv = process.argv.slice(1);
const MUTE_AUDIO = argv.includes('--mute-audio') || process.env.PLAY_DEAD_MUTE === '1';
const TUNE_MODE = argv.includes('--tune') || process.env.PLAY_DEAD_TUNE === '1';
const FORCE_SIMULATED =
  argv.includes('--force-simulated') || process.env.PLAY_DEAD_NO_KEYCHAIN === '1';

function readArgValue(flagName, envName) {
  const prefix = `${flagName}=`;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === flagName && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (argv[i].startsWith(prefix)) {
      return argv[i].slice(prefix.length);
    }
  }
  return process.env[envName] || null;
}

const SCENE_MODE = readArgValue('--scene', 'PLAY_DEAD_SCENE') || 'bear-round';
const CAPTURE_WIDTH = Number(readArgValue('--width', 'PLAY_DEAD_WIDTH')) || 0;
const CAPTURE_HEIGHT = Number(readArgValue('--height', 'PLAY_DEAD_HEIGHT')) || 0;
const ROUND_CAPTURE = process.env.PLAY_DEAD_ROUND_CAPTURE === '1' &&
  FORCE_SIMULATED && MUTE_AUDIO && !TUNE_MODE;
const RECORD_SESSION = argv.includes('--record-session') && !FORCE_SIMULATED &&
  !TUNE_MODE && SCENE_MODE === 'bear-round';
const HEADLESS_HIDDEN = argv.includes('--hidden') || process.env.PLAY_DEAD_HIDDEN === '1';

// Register secure standard scheme before app.whenReady() so fetch() works cleanly without file://.
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'playdead',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

function resolveOwnBearPath() {
  if (process.env.PLAY_DEAD_NO_OWN_BEAR === '1') {
    return null;
  }
  const bearPath = path.join(APP_ROOT, 'assets', 'own', 'bear.glb');
  try {
    return fs.statSync(bearPath).isFile() ? bearPath : null;
  } catch {
    return null;
  }
}

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.bin': 'application/octet-stream',
};

const FORBIDDEN_SERVE_EXT_RE = /\.(glb|gltf|fbx|blend|key)$/i;
const FORBIDDEN_PACKED_RE = /(?:^|\/)(?:a\d+\.bin|index\.bin)$/i;
const OWN_GLB_URL_RE = /^\/(?:src\/renderer\/)?assets\/own\/([a-z0-9][a-z0-9._-]*\.glb)$/i;

function resolveOwnGlbPath(fileName) {
  if (fileName === 'bear.glb') return resolveOwnBearPath();
  const fullPath = path.join(APP_ROOT, 'assets', 'own', fileName);
  try {
    return fs.statSync(fullPath).isFile() ? fullPath : null;
  } catch {
    return null;
  }
}

function registerAppProtocol() {
  protocol.handle('playdead', async (request) => {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return new Response('Bad request', { status: 400 });
    }
    if (url.hostname !== 'app') {
      return new Response('Forbidden host', { status: 403 });
    }

    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response('Bad path', { status: 400 });
    }

    // Serve our own local models under assets/own/*.glb if present (outside git).
    const ownGlbMatch = pathname.match(OWN_GLB_URL_RE);
    if (ownGlbMatch) {
      const ownPath = resolveOwnGlbPath(ownGlbMatch[1]);
      if (!ownPath) {
        return new Response('Not found', { status: 404 });
      }
      try {
        const data = await fs.promises.readFile(ownPath);
        return new Response(data, {
          status: 200,
          headers: {
            'content-type': 'model/gltf-binary',
            'cache-control': 'no-store',
          },
        });
      } catch {
        return new Response('Not found', { status: 404 });
      }
    }

    if (FORBIDDEN_SERVE_EXT_RE.test(pathname) || FORBIDDEN_PACKED_RE.test(pathname)) {
      return new Response('Forbidden asset type', { status: 403 });
    }

    // Map regular app assets under APP_ROOT.
    const relPath = pathname === '/' ? 'src/renderer/index.html' : pathname.replace(/^\/+/, '');
    const normalized = path.normalize(relPath);
    if (
      normalized.startsWith('..') ||
      normalized.startsWith('.git') ||
      normalized.startsWith('_') ||
      normalized.startsWith(`assets${path.sep}licensed`)
    ) {
      return new Response('Forbidden', { status: 403 });
    }

    const fullPath = path.resolve(APP_ROOT, normalized);
    if (!fullPath.startsWith(APP_ROOT + path.sep)) {
      return new Response('Forbidden', { status: 403 });
    }

    try {
      const stat = await fs.promises.stat(fullPath);
      if (!stat.isFile()) {
        return new Response('Not found', { status: 404 });
      }
      const data = await fs.promises.readFile(fullPath);
      const ext = path.extname(fullPath).toLowerCase();
      return new Response(data, {
        status: 200,
        headers: {
          'content-type': MIME_BY_EXT[ext] || 'application/octet-stream',
          'cache-control': 'no-store',
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

// Read the key once at startup in the main process only.
const initialApiKey = FORCE_SIMULATED ? null : readPresageApiKeyFromKeychain();
const sdkBridge = new MainSdkBridge(initialApiKey);
const tuneLogger = new TuneLogger({ enabled: TUNE_MODE });

let mainWindow = null;

function createWindow() {
  const exactCapture = CAPTURE_WIDTH > 0 && CAPTURE_HEIGHT > 0;
  const win = new BrowserWindow({
    width: exactCapture ? CAPTURE_WIDTH : 1280,
    height: exactCapture ? CAPTURE_HEIGHT : 800,
    minWidth: exactCapture ? CAPTURE_WIDTH : 960,
    minHeight: exactCapture ? CAPTURE_HEIGHT : 640,
    useContentSize: true,
    frame: !exactCapture,
    enableLargerThanScreen: exactCapture,
    title: 'Play Dead',
    backgroundColor: '#0e1923',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  if (exactCapture) {
    win.setContentSize(CAPTURE_WIDTH, CAPTURE_HEIGHT);
  }

  if (MUTE_AUDIO) {
    win.webContents.setAudioMuted(true);
  }

  // Block popups and navigation away from the bundled page.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  win.once('ready-to-show', () => {
    if (!HEADLESS_HIDDEN) {
      win.show();
    }
  });

  win.on('closed', () => {
    mainWindow = null;
    tuneLogger.close();
    sdkBridge.stopCameraSession().catch(() => {});
  });

  win.loadURL('playdead://app/src/renderer/index.html');
  mainWindow = win;

  if (ROUND_CAPTURE) {
    require('../../scripts/capture-bear-round.cjs')(win, app).catch(err => {
      console.error('[round-capture]', err);
      app.exit(1);
    });
  } else if (process.env.PLAY_DEAD_START_CHECK_CAPTURE && FORCE_SIMULATED) {
    require('../../scripts/capture-start-check.cjs')(win, app, process.env.PLAY_DEAD_START_CHECK_CAPTURE).catch(err => {
      console.error('[start-check]', err);
      app.exit(1);
    });
  } else if (process.env.PLAY_DEAD_VERIFY === '1') {
    const runVerifyDriver = require('../../scripts/verify-driver.cjs');
    runVerifyDriver(win, app, { muteAudio: MUTE_AUDIO, tuneMode: TUNE_MODE }).catch((err) => {
      console.error('[verify] failed:', err);
      app.exit(1);
    });
  } else if (process.env.PLAY_DEAD_BEAR_CAPTURE === '1') {
    const runBearCapture = require('../../scripts/capture-bear-close.cjs');
    runBearCapture(win, app, { muteAudio: MUTE_AUDIO }).catch((err) => {
      console.error('[bear-capture] failed:', err);
      app.exit(1);
    });
  } else if (process.env.PLAY_DEAD_VALLEY_CAPTURE === '1') {
    const runValleyCapture = require('../../scripts/capture-valley.cjs');
    runValleyCapture(win, app, { muteAudio: MUTE_AUDIO }).catch((err) => {
      console.error('[valley-capture] failed:', err);
      app.exit(1);
    });
  }
  return win;
}

// One owned asset. Keep the renderer's visit request parameter-free.
const visitor = require('../../scripts/eagle/profile.cjs').eagle;
ipcMain.handle('playdead:visit', async event => {
  if (SCENE_MODE !== 'bear-round' ||
      event.sender !== mainWindow?.webContents ||
      event.senderFrame?.url !== 'playdead://app/src/renderer/index.html') return null;
  try {
    const bytes = await fs.promises.readFile(path.join(APP_ROOT, visitor.asset));
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  } catch {
    return null;
  }
});

ipcMain.handle('playdead:getBootConfig', () => {
  return {
    hasApiKey: sdkBridge.hasApiKey(),
    sdkVersion: sdkBridge.getSdkVersion(),
    telemetryEnabled: false,
    platform: process.platform,
    forceSimulated: FORCE_SIMULATED,
    muted: MUTE_AUDIO,
    tuneMode: TUNE_MODE,
    sceneMode: SCENE_MODE,
    roundCapture: ROUND_CAPTURE,
    recordSession: RECORD_SESSION,
    hasOwnBear: Boolean(resolveOwnBearPath()),
    captureSize:
      CAPTURE_WIDTH > 0 && CAPTURE_HEIGHT > 0
        ? { width: CAPTURE_WIDTH, height: CAPTURE_HEIGHT }
        : null,
  };
});

function isGamePage(event) {
  return event.sender === mainWindow?.webContents &&
    event.senderFrame?.url === 'playdead://app/src/renderer/index.html';
}

ipcMain.handle('playdead:saveSession', async (event, data) => {
  if (!RECORD_SESSION || !isGamePage(event)) return false;
  try {
    const { saveSession } = await import('./session-files.mjs');
    await saveSession(data);
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle('playdead:loadSession', async event => {
  if (!ROUND_CAPTURE || !isGamePage(event) ||
      process.env.PLAY_DEAD_DEMO !== 'replay' || !process.env.PLAY_DEAD_SESSION) return null;
  const { loadSession } = await import('./session-files.mjs');
  return (await loadSession(process.env.PLAY_DEAD_SESSION)).data;
});

ipcMain.handle('playdead:startTuneRun', (_event, source) => {
  if (!TUNE_MODE) return { active: false, filePath: null };
  return tuneLogger.startRun(source);
});

ipcMain.on('playdead:writeTuneRecord', (_event, record) => {
  if (!TUNE_MODE) return;
  tuneLogger.write(record);
});

ipcMain.handle('playdead:endTuneRun', () => {
  if (!TUNE_MODE) return { active: false, filePath: null };
  const fp = tuneLogger.getFilePath();
  tuneLogger.close();
  return { active: false, filePath: fp };
});

ipcMain.handle('playdead:startLiveCamera', async () => {
  if (FORCE_SIMULATED) {
    return {
      ok: false,
      error: 'App started in forced simulated mode.',
    };
  }
  return sdkBridge.startCameraSession({
    requestMacPermission: async () => {
      if (process.platform !== 'darwin') return true;
      const status = systemPreferences.getMediaAccessStatus('camera');
      if (status === 'granted') return true;
      if (status === 'denied' || status === 'restricted') return false;
      return systemPreferences.askForMediaAccess('camera');
    },
    onFrame: (frame) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('playdead:signalFrame', frame);
      }
    },
    onError: (err) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('playdead:sdkError', err);
      }
    },
    onCameraState: (state) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('playdead:cameraState', state);
      }
    },
    onDiagnosticEvent: (ev) => {
      if (TUNE_MODE) {
        tuneLogger.writeDiagnostic(ev);
      }
    },
  });
});

// The mirror picture goes only to this window for setup, framing help or "Show me".
ipcMain.on('playdead:setMirror', (_event, on) => {
  sdkBridge?.setMirror(on ? frame => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('playdead:mirrorFrame', frame);
  } : null);
});

ipcMain.handle('playdead:stopLiveCamera', async () => {
  return sdkBridge.stopCameraSession();
});

app.whenReady().then(() => {
  registerAppProtocol();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

let quitting = false;
app.on('before-quit', async (event) => {
  if (quitting) return;
  quitting = true;
  event.preventDefault();
  try {
    tuneLogger.close();
    await sdkBridge.shutdown();
  } finally {
    app.exit(0);
  }
});

app.on('window-all-closed', () => {
  app.quit();
});
