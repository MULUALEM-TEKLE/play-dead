'use strict';

/**
 * Electron main process for Play Dead.
 *
 * - Reads `presage-api-key` from macOS Keychain ONCE at startup (never prints,
 *   writes, commits, or sends it to the renderer).
 * - Starts with the camera OFF by default.
 * - Turns SmartSpectra SDK telemetry OFF (`enableTelemetry: false`).
 * - Supports `--mute-audio` and `--force-simulated` CLI switches.
 */

const path = require('path');
const { app, BrowserWindow, ipcMain, systemPreferences } = require('electron');
const { readPresageApiKeyFromKeychain } = require('./keychain.cjs');
const { MainSdkBridge } = require('./sdk-bridge.cjs');

const argv = process.argv.slice(1);
const MUTE_AUDIO = argv.includes('--mute-audio') || process.env.PLAY_DEAD_MUTE === '1';
const FORCE_SIMULATED =
  argv.includes('--force-simulated') || process.env.PLAY_DEAD_NO_KEYCHAIN === '1';

// Read the key once at startup in the main process only.
const initialApiKey = FORCE_SIMULATED ? null : readPresageApiKeyFromKeychain();
const sdkBridge = new MainSdkBridge(initialApiKey);

let mainWindow = null;

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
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

  if (MUTE_AUDIO) {
    win.webContents.setAudioMuted(true);
  }

  // Block popups and navigation away from the bundled page.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  win.once('ready-to-show', () => {
    win.show();
  });

  win.on('closed', () => {
    mainWindow = null;
    sdkBridge.stopCameraSession().catch(() => {});
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  mainWindow = win;

  if (process.env.PLAY_DEAD_VERIFY === '1') {
    const runVerifyDriver = require('../../scripts/verify-driver.cjs');
    runVerifyDriver(win, app, { muteAudio: MUTE_AUDIO }).catch((err) => {
      console.error('[verify] failed:', err);
      app.exit(1);
    });
  }
  return win;
}

ipcMain.handle('playdead:getBootConfig', () => {
  return {
    hasApiKey: sdkBridge.hasApiKey(),
    sdkVersion: sdkBridge.getSdkVersion(),
    telemetryEnabled: false,
    platform: process.platform,
    forceSimulated: FORCE_SIMULATED,
    muted: MUTE_AUDIO,
  };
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
  });
});

ipcMain.handle('playdead:stopLiveCamera', async () => {
  return sdkBridge.stopCameraSession();
});

app.whenReady().then(() => {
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
    await sdkBridge.shutdown();
  } finally {
    app.exit(0);
  }
});

app.on('window-all-closed', () => {
  app.quit();
});
