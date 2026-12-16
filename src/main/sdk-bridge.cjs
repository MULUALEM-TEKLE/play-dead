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

const path = require('path');
const { pathToFileURL } = require('url');

function getSdkPackage() {
  const core = require('@smartspectra/node-sdk');
  const messages = require('@smartspectra/node-sdk/messages');
  return { core, messages };
}

class MainSdkBridge {
  constructor(apiKey) {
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
    const key = this._readKeyForSdkOnly();
    const probe = new core.SmartSpectraSDK({
      apiKey: key || '',
      requestedMetrics: [
        ...core.breathingMetrics,
        ...core.cardioMetrics,
        ...core.faceMetrics,
      ],
      enableTelemetry: false,
      logLevel: core.SmartSpectraLogLevel.kWarning,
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

  async startCameraSession({ onFrame, onError, onCameraState, requestMacPermission }) {
    if (this._stoppingPromise) {
      await this._stoppingPromise;
    }
    if (this.active) {
      return { ok: true };
    }
    if (!this._hasKey()) {
      return {
        ok: false,
        error: 'Presage API key was not found in macOS Keychain (presage-api-key). Use Simulated mode.',
      };
    }

    if (typeof requestMacPermission === 'function') {
      const granted = await requestMacPermission();
      if (!granted) {
        return {
          ok: false,
          error: 'Camera permission was denied in macOS. Allow camera access or use Simulated mode.',
        };
      }
    }

    const { core, messages } = getSdkPackage();
    const mapper = await this._ensureMapper();
    mapper.reset();
    mapper.setCameraActive(true, Date.now());

    this.onFrameCb = onFrame;
    this.onErrorCb = onError;
    this.onCameraStateCb = onCameraState;

    const sdk = new core.SmartSpectraSDK({
      apiKey: this._readKeyForSdkOnly(),
      requestedMetrics: [
        ...core.breathingMetrics,
        ...core.cardioMetrics,
        ...core.faceMetrics,
      ],
      enableTelemetry: false,
      logLevel: core.SmartSpectraLogLevel.kWarning,
    });

    this.sdk = sdk;

    sdk.on('processingStatus', (status) => {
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
      mapper.setCameraActive(isRunning || status === core.ProcessingStatus.kStarting, Date.now());
      if (this.onCameraStateCb) {
        this.onCameraStateCb({ active: this.active && (isRunning || status === core.ProcessingStatus.kStarting), status: label });
      }
    });

    sdk.on('validationStatus', (code, _tsUs, hint) => {
      mapper.onValidationStatus(code, hint || '', Date.now());
    });

    sdk.on('metrics', (buf) => {
      try {
        const decoded = messages.decodeMetrics(buf);
        mapper.onMetrics(decoded, Date.now());
      } catch (err) {
        if (this.onErrorCb) {
          this.onErrorCb({
            code: 'DECODE_ERROR',
            message: 'Could not read metrics packet.',
            retryable: true,
          });
        }
      }
    });

    sdk.on('error', (code, message, retryable) => {
      // Never leak key text if an upstream error string ever echoed anything sensitive.
      const safeMessage = sanitizeErrorMessage(message, this._readKeyForSdkOnly());
      if (this.onErrorCb) {
        this.onErrorCb({ code, message: safeMessage, retryable: Boolean(retryable) });
      }
    });

    try {
      sdk.useCamera(core.CameraSelection.default, {
        width: 1280,
        height: 720,
        fps: 30,
      });
      sdk.start();
    } catch (err) {
      const safeMessage = sanitizeErrorMessage(err?.message || String(err), this._readKeyForSdkOnly());
      await this.stopCameraSession();
      return { ok: false, error: safeMessage };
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

function sanitizeErrorMessage(message, secretKey) {
  let text = String(message || 'SmartSpectra SDK error.');
  if (secretKey && text.includes(secretKey)) {
    text = text.split(secretKey).join('[redacted]');
  }
  return text;
}

module.exports = {
  MainSdkBridge,
  sanitizeErrorMessage,
};
