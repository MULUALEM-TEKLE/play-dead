'use strict';

/**
 * Main-process bridge to the real @smartspectra/node-sdk.
 *
 * Security & privacy invariants:
 * - Holds the Presage API key solely inside this main-process closure.
 * - Never prints, logs, writes, or sends the API key to any window or IPC caller.
 * - Always sets `enableTelemetry: false`.
 * - Never opens the camera at startup or during dry-run checks; only opens the
 *   camera when the user explicitly consents and starts a live session.
 * - Immediately releases the camera on stop, window close, or app exit.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

function getSdkPackage() {
  const core = require('@smartspectra/node-sdk');
  const messages = require('@smartspectra/node-sdk/messages');
  return { core, messages };
}

// SDK PixelFormat: 0 RGB, 1 BGR, 2 RGBA, 3 BGRA.
const MIRROR_W = 320, MIRROR_H = 180, MIRROR_MS = 66;

class MainSdkBridge {
  // cb(frame) receives { width, height, data: RGBA Uint8Array } about 15 times a second.
  setMirror(cb) { this.mirrorCb = cb || null; }

  _sendMirror(buf, width, height, stride, pixelFormat) {
    const now = Date.now();
    if (now - (this._mirrorAt || 0) < MIRROR_MS || !width || !height) return;
    this._mirrorAt = now;
    const bpp = pixelFormat >= 2 ? 4 : 3, bgr = pixelFormat === 1 || pixelFormat === 3;
    const row = stride || width * bpp;
    const out = new Uint8Array(MIRROR_W * MIRROR_H * 4);
    // Cover-fit crop to 16:9, nearest sample.
    const scale = Math.min(width / MIRROR_W, height / MIRROR_H);
    const ox = (width - MIRROR_W * scale) / 2, oy = (height - MIRROR_H * scale) / 2;
    for (let y = 0; y < MIRROR_H; y++) {
      const sy = Math.min(height - 1, Math.floor(oy + y * scale)) * row;
      for (let x = 0; x < MIRROR_W; x++) {
        const si = sy + Math.min(width - 1, Math.floor(ox + x * scale)) * bpp, di = (y * MIRROR_W + x) * 4;
        out[di] = buf[bgr ? si + 2 : si];
        out[di + 1] = buf[si + 1];
        out[di + 2] = buf[bgr ? si : si + 2];
        out[di + 3] = 255;
      }
    }
    this.mirrorCb({ width: MIRROR_W, height: MIRROR_H, data: out });
  }

  constructor(apiKey, loadSdk = getSdkPackage) {
    this._loadSdk = loadSdk;
    // Keep the secret strictly private via getterless WeakMap / closure or non-enumerable private slot.
    let secretKey = typeof apiKey === 'string' && apiKey.trim().length > 0 ? apiKey.trim() : null;

    this._hasKey = () => secretKey !== null;
    this._readKeyForSdkOnly = () => secretKey;
    this._clearKey = () => {
      secretKey = null;
    };

    this.sdk = null;
    this.mapper = null;
    this.active = false;
    this.emitTimer = null;
    this.onFrameCb = null;
    this.onErrorCb = null;
    this.onCameraStateCb = null;
    this._stoppingPromise = null;
  }

  hasApiKey() {
    return this._hasKey();
  }

  getSdkVersion() {
    try {
      const { core } = getSdkPackage();
      return core.SmartSpectraSDK?.version ?? 'unknown';
    } catch {
      return 'unavailable';
    }
  }

  /**
   * Dry-run check that loads @smartspectra/node-sdk and constructs a stopped
   * SDK instance with enableTelemetry: false WITHOUT opening any camera or
   * calling start(). Safe to run in automated verification.
   */
  async verifySdkBindingWithoutCamera() {
    const { core } = getSdkPackage();
    const probe = new core.SmartSpectraSDK({
      // A binding probe never needs the player's key.
      apiKey: '',
      requestedMetrics: [
        ...core.breathingMetrics,
        ...core.cardioMetrics,
        ...core.faceMetrics,
      ],
      enableTelemetry: false,
      logLevel: core.SmartSpectraLogLevel.kNone,
    });
    const version = core.SmartSpectraSDK.version;
    const telemetryEnabled = probe._options ? Boolean(probe._options.enableTelemetry) : false;
    await probe.destroy();
    return {
      sdkLoaded: true,
      sdkVersion: version,
      hasApiKey: this._hasKey(),
      telemetryEnabled,
      cameraOpened: false,
    };
  }

  async _ensureMapper() {
    if (!this.mapper) {
      const mapperUrl = pathToFileURL(
        path.join(__dirname, '..', 'signal', 'sdk-mapper.mjs'),
      ).href;
      const mod = await import(mapperUrl);
      this.mapper = new mod.SmartSpectraSignalMapper();
    }
    return this.mapper;
  }

  async startCameraSession(options) {
    try {
      return await this._startCameraSession(options);
    } catch (err) {
      // Permission requests, binding setup and the SDK constructor can also throw.
      const code = safeErrorCode(err?.code);
      const detail = sanitizeErrorMessage(err?.message || String(err), this._readKeyForSdkOnly());
      await this.stopCameraSession();
      return { ok: false, errorCode: code, error: translateSdkError(code, detail) };
    }
  }

  async _startCameraSession({ onFrame, onError, onCameraState, onDiagnosticEvent, requestCameraPermission }) {
    if (this._stoppingPromise) {
      await this._stoppingPromise;
    }
    if (this.active) {
      return { ok: true };
    }
    if (!this._hasKey()) {
      return {
        ok: false,
        errorCode: 'NO_API_KEY',
        error:
          'No Presage key found. Set PRESAGE_API_KEY in the project’s .env file and restart, or play in simulated mode.',
      };
    }

    if (typeof requestCameraPermission === 'function') {
      const granted = await requestCameraPermission();
      if (!granted) {
        return {
          ok: false,
          errorCode: 'PERMISSION_DENIED',
          error: translateSdkError('PERMISSION_DENIED', ''),
        };
      }
    }

    const { core, messages } = this._loadSdk();
    const mapper = await this._ensureMapper();
    mapper.reset();
    mapper.setCameraActive(true, Date.now());

    this.onFrameCb = onFrame;
    this.onErrorCb = onError;
    this.onCameraStateCb = onCameraState;
    this.onDiagnosticEventCb = onDiagnosticEvent || null;

    const requestedMetrics = [
      ...core.breathingMetrics,
      ...core.cardioMetrics,
      ...core.faceMetrics,
    ];

    const sdk = new core.SmartSpectraSDK({
      apiKey: this._readKeyForSdkOnly(),
      requestedMetrics,
      enableTelemetry: false,
      logLevel: core.SmartSpectraLogLevel.kNone,
    });

    this.sdk = sdk;

    let cameraCount = null;
    try {
      const cams = core.SmartSpectraSDK.availableCameras();
      cameraCount = Array.isArray(cams) ? cams.length : null;
    } catch {
      cameraCount = null;
    }

    let sdkCacheFileCount = null;
    try {
      if (process.platform === 'darwin' && this.onDiagnosticEventCb) {
        const cacheDir = path.join(os.homedir(), 'Library', 'Caches', 'SmartSpectraSDK');
        sdkCacheFileCount = fs.existsSync(cacheDir) ? fs.readdirSync(cacheDir).length : -1;
      }
    } catch {
      sdkCacheFileCount = null;
    }

    const requestedCamera = { width: 1280, height: 720, fps: 30 };

    if (this.onDiagnosticEventCb) {
      this.onDiagnosticEventCb({
        event: 'sdk_session_start',
        source: 'sdk',
        sdkVersion: core.SmartSpectraSDK.version,
        requestedMetrics,
        requestedWidth: requestedCamera.width,
        requestedHeight: requestedCamera.height,
        requestedFps: requestedCamera.fps,
        cameraCount,
        sdkCacheFileCount,
      });
    }

    let lastRawValidationCode = null;
    let starting = true, startFailure = null;
    let startedProcessing = false;

    sdk.on('processingStatus', (status) => {
      if (this.sdk !== sdk) return;
      const statusNames = {
        0: 'uninitialized',
        1: 'idle',
        2: 'starting',
        3: 'running',
        4: 'stopping',
        5: 'error',
      };
      const label = statusNames[status] || 'unknown';
      const isRunning = status === core.ProcessingStatus.kRunning;
      if (isRunning || status === core.ProcessingStatus.kStarting) startedProcessing = true;
      if (label === 'error' || (label === 'idle' && startedProcessing)) {
        // The native status and detailed error arrive on separate callbacks.
        // Allow the actual reason to win, but never leave Start Check hanging.
        setTimeout(() => {
          if (this.sdk === sdk) reportError('TERMINAL', 'SmartSpectra stopped processing.', false);
        }, 250);
      }
      mapper.setCameraActive(isRunning || status === core.ProcessingStatus.kStarting, Date.now());
      if (this.onDiagnosticEventCb) {
        this.onDiagnosticEventCb({
          event: 'sdk_status',
          source: 'sdk',
          status: label,
          statusCode: status,
        });
      }
      if (this.onCameraStateCb) {
        this.onCameraStateCb({ active: this.active && (isRunning || status === core.ProcessingStatus.kStarting), status: label });
      }
    });

    sdk.on('validationStatus', (code, tsUs, hint) => {
      const now = Date.now();
      const safeHint = hint ? sanitizeErrorMessage(hint, this._readKeyForSdkOnly()) : '';
      mapper.onValidationStatus(code, safeHint, now);
      if (this.onDiagnosticEventCb && code !== lastRawValidationCode) {
        lastRawValidationCode = code;
        this.onDiagnosticEventCb({
          event: 'sdk_validation',
          source: 'sdk',
          validationCodeInt: code,
          validationCode: mapper.currentValidationKey || 'UNKNOWN',
          sdkTimestampUs: Number(tsUs || 0),
          hint: safeHint.slice(0, 120),
        });
      }
    });

    sdk.on('frameSentThrough', (sent, tsUs) => {
      mapper.onFrameSentThrough(Boolean(sent), tsUs, Date.now());
    });

    // Metadata goes to the mapper. Pixels go only to the on-screen mirror,
    // downscaled for setup, framing help or "Show me". Never logged or stored.
    sdk.on('videoOutput', (buf, width, height, stride, pixelFormat) => {
      mapper.onVideoFrameMeta(width, height);
      if (this.mirrorCb) this._sendMirror(buf, width, height, stride, pixelFormat);
    });

    sdk.on('metrics', (buf) => {
      if (this.sdk !== sdk) return;
      try {
        const decoded = messages.decodeMetrics(buf);
        mapper.onMetrics(decoded, Date.now());
      } catch (err) {
        if (this.onDiagnosticEventCb) {
          this.onDiagnosticEventCb({
            event: 'sdk_error',
            source: 'sdk',
            errorCode: 'DECODE_ERROR',
            errorMessage: 'Could not decode metrics packet.',
            retryable: true,
          });
        }
        if (this.onErrorCb) {
          this.onErrorCb({
            code: 'DECODE_ERROR',
            message: 'Could not read metrics packet.',
            retryable: true,
          });
        }
      }
    });

    const reportError = (rawCode, message, retryable) => {
      if (this.sdk !== sdk) return;
      // Native errors may include credentials. Only forward known codes and our own text.
      const code = safeErrorCode(rawCode);
      const safeRaw = sanitizeErrorMessage(message, this._readKeyForSdkOnly());
      const friendly = translateSdkError(code, safeRaw);
      mapper.onSdkError(code);
      if (this.onDiagnosticEventCb) {
        this.onDiagnosticEventCb({
          event: 'sdk_error',
          source: 'sdk',
          errorCode: code,
          errorMessage: friendly,
          retryable: Boolean(retryable),
        });
      }
      if (starting) {
        startFailure ??= { ok: false, errorCode: code, error: friendly };
        return;
      }
      // Disarm the session before a subsequent terminal event can mask the
      // original failure. Never block the UI on native camera teardown.
      void this.stopCameraSession();
      onError?.({ code, message: friendly, retryable: Boolean(retryable) });
    };
    sdk.on('error', reportError);

    try {
      sdk.useCamera(core.CameraSelection.default, requestedCamera);
      if (!startFailure) sdk.start();
    } catch (err) {
      reportError(err?.code ?? err?.status ?? 'START_FAILED', err?.message || String(err), err?.retryable);
    }
    starting = false;
    if (startFailure) {
      await this.stopCameraSession();
      return startFailure;
    }

    this.active = true;
    if (this.onCameraStateCb) {
      this.onCameraStateCb({ active: true, status: 'starting' });
    }

    // Emit normalized SignalFrame at 30 Hz while active.
    this.emitTimer = setInterval(() => {
      if (!this.active || !this.mapper || !this.onFrameCb) return;
      this.onFrameCb(this.mapper.getFrame(Date.now()));
    }, 33);

    return { ok: true };
  }

  async stopCameraSession() {
    if (this._stoppingPromise) return this._stoppingPromise;

    this._stoppingPromise = (async () => {
      this.active = false;
      if (this.emitTimer) {
        clearInterval(this.emitTimer);
        this.emitTimer = null;
      }
      if (this.mapper) {
        this.mapper.setCameraActive(false, Date.now());
      }

      const sdk = this.sdk;
      this.sdk = null;
      if (sdk) {
        try {
          await sdk.stopAsync();
        } catch {
          // Ignore stop errors during teardown.
        }
        try {
          await sdk.destroy();
        } catch {
          // Ignore destroy errors during teardown.
        }
      }

      if (this.onCameraStateCb) {
        this.onCameraStateCb({ active: false, status: 'idle' });
      }
    })();

    try {
      await this._stoppingPromise;
    } finally {
      this._stoppingPromise = null;
    }
    return { ok: true };
  }

  async shutdown() {
    await this.stopCameraSession();
    this._clearKey();
  }
}

function safeErrorCode(code) {
  if (code === '401' || code === '402') return Number(code);
  if (Number.isInteger(code) || code === 'TERMINAL' || code === 'PERMISSION_DENIED') return code;
  return 'START_FAILED';
}

function sanitizeErrorMessage(message, secretKey) {
  let text = String(message || 'SmartSpectra SDK error.');
  if (secretKey && text.includes(secretKey)) {
    text = text.split(secretKey).join('[redacted]');
  }
  return text;
}

/**
 * Translate SmartSpectra error codes and raw messages into plain English
 * instructions telling the player what happened and what to do next.
 */
function translateSdkError(code, rawMessage = '', platform = process.platform) {
  const lower = String(rawMessage || '').toLowerCase();

  // A model metadata failure may be wrapped as a network or auth error.
  if (code === 4 || Number(code) === 402 || /\b402\b|insufficient\s+credits/.test(lower)) {
    return 'Your Presage key has no credits left. Add credits at physiology.presagetech.com, or play in simulated mode.';
  }

  if (code === 2 || code === 13 || code === 401 || /api key|unauthorized|authentication|401/.test(lower)) {
    const location = platform === 'darwin'
      ? 'presage-api-key in Keychain or PRESAGE_API_KEY in .env (Keychain takes priority)'
      : 'PRESAGE_API_KEY in .env';
    return `Presage refused the API key. Check it at physiology.presagetech.com, update ${location} and restart. You can also play in simulated mode.`;
  }

  if (
    code === 'PERMISSION_DENIED' ||
    lower.includes('permission') ||
    lower.includes('not authorized for media') ||
    lower.includes('denied')
  ) {
    const instruction = platform === 'darwin'
      ? 'Open System Settings > Privacy & Security > Camera and allow Electron or Play Dead.'
      : platform === 'win32'
        ? 'In Windows Settings, search for Camera privacy settings and allow camera access for desktop apps.'
        : 'Check your desktop privacy settings and camera device permissions.';
    return `Camera permission is off. ${instruction} Try again or switch to Simulated mode.`;
  }

  if (code === 7 || lower.includes('camera') && (lower.includes('unavailable') || lower.includes('busy') || lower.includes('not found'))) {
    return 'The camera could not open. Close other apps that use the camera, check that a camera is connected, and try again. Or switch to Simulated mode.';
  }

  if (lower.includes('credit') || lower.includes('quota') || lower.includes('exhausted')) {
    return 'Your Presage account quota or credits are used up. Check your plan at physiology.presagetech.com, or switch to Simulated mode.';
  }

  if (code === 5 || code === 6 || lower.includes('network') || lower.includes('connect') || lower.includes('dns') || lower.includes('timeout') || lower.includes('offline')) {
    return 'No internet connection to Presage. Live sensing needs internet to check your key. Reconnect and try again, or switch to Simulated mode.';
  }

  if (code === 14 || lower.includes('frame rate')) {
    return 'Camera frame rate stayed too low. Add light on your face, close heavy apps, and try again. Or switch to Simulated mode.';
  }

  if (code === 3 || lower.includes('configuration')) {
    return 'SmartSpectra could not start with this camera configuration. Try again or switch to Simulated mode.';
  }

  return 'The camera or SmartSpectra SDK could not start. Check your camera and internet connection, or switch to Simulated mode.';
}

module.exports = {
  MainSdkBridge,
  sanitizeErrorMessage,
  translateSdkError,
};
