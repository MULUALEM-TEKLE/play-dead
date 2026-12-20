import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { format } from 'node:util';
import { loadPresageKey } from '../src/main/presage-key.cjs';
import { MainSdkBridge } from '../src/main/sdk-bridge.cjs';
import { TuneLogger } from '../src/main/tune-logger.cjs';

function tempDir(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'play dead '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('macOS prefers Keychain with or without .env and falls back when missing', t => {
  const root = tempDir(t);
  const keychain = randomUUID(), file = randomUUID();
  const load = key => loadPresageKey({ root, platform: 'darwin', readKeychain: () => key });
  for (const withFile of [false, true]) {
    if (withFile) fs.writeFileSync(path.join(root, '.env'), 'PRESAGE_API_KEY=' + file);
    const found = load(keychain), missing = load(null);
    assert.equal(found.source, 'keychain');
    assert.ok(found.key === keychain);
    assert.equal(missing.source, withFile ? 'file' : null);
    assert.ok(missing.key === (withFile ? file : null));
  }
});

test('Windows and Linux read the root file without running security or exporting values', t => {
  const root = tempDir(t), key = randomUUID();
  const file = path.join(root, '.env');
  const readKeychain = () => assert.fail('Unexpected Keychain lookup');
  const previous = process.env.PRESAGE_API_KEY;
  for (const platform of ['win32', 'linux']) {
    const load = () => loadPresageKey({ root, platform, readKeychain });
    for (const text of ['', 'PRESAGE_API_KEY=   ', 'BAD_KEY=ignored', 'PRESAGE_API_KEY']) {
      fs.writeFileSync(file, text);
      assert.ok(load().key === null);
    }
    fs.writeFileSync(file, `\uFEFFPRESAGE_API_KEY = "${key}=#" # comment\r\nOTHER_SETTING=ignored\r\n`);
    assert.ok(load().key === key + '=#');
    assert.ok(process.env.PRESAGE_API_KEY === previous);
  }
  assert.ok(loadPresageKey({ root, platform: 'darwin', readKeychain, forceSimulated: true }).key === null);
});

test('missing key never requests camera access or loads the SDK', async () => {
  const unexpected = () => assert.fail('Unexpected camera or SDK access');
  const bridge = new MainSdkBridge(null, unexpected);
  const result = await bridge.startCameraSession({ requestCameraPermission: unexpected });
  assert.equal(result.errorCode, 'NO_API_KEY');
  assert.match(result.error, /PRESAGE_API_KEY.*\.env/);
});

test('process stdout and stderr contain no file key when SDK startup throws', t => {
  const root = tempDir(t), key = randomUUID();
  fs.writeFileSync(path.join(root, '.env'), 'PRESAGE_API_KEY=' + key);
  const result = spawnSync(process.execPath, ['-e', `
    const { loadPresageKey } = require('./src/main/presage-key.cjs');
    const { MainSdkBridge } = require('./src/main/sdk-bridge.cjs');
    const { key } = loadPresageKey({ root: process.argv[1], platform: 'win32' });
    const bridge = new MainSdkBridge(key, () => { throw new Error('Authentication failed for ' + key); });
    bridge.startCameraSession({}).then(({ error }) => {
      if (!key || !error?.includes('refused the API key')) process.exitCode = 1;
      if (error?.includes(key)) process.exitCode = 1;
    });
  `, root], { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.ok(!result.stdout.includes(key) && !result.stderr.includes(key), 'A credential leaked into output');
});

test('a rejected key never appears in console output, tune logs or renderer errors', async t => {
  const root = tempDir(t), key = randomUUID();
  const output = [];
  for (const method of ['log', 'warn', 'info', 'error', 'debug']) {
    t.mock.method(console, method, (...args) => output.push(format(...args)));
  }
  const logger = new TuneLogger({ enabled: true, baseDir: root });
  const { filePath } = logger.startRun('sdk');
  const listeners = {};
  const core = {
    breathingMetrics: [], cardioMetrics: [], faceMetrics: [],
    CameraSelection: {}, SmartSpectraLogLevel: { kNone: 4 },
    SmartSpectraSDK: class {
      constructor(options) {
        if (options.apiKey !== key || options.logLevel !== 4) throw new Error('Unexpected SDK options');
      }
      on(name, handler) { listeners[name] = handler; }
      useCamera() {}
      start() { listeners.error(2, `Access denied for API key ${key} (${key})`); }
      async stopAsync() {}
      async destroy() {}
    },
  };
  const bridge = new MainSdkBridge(key, () => ({ core }));
  const throwing = new MainSdkBridge(key, () => {
    throw Object.assign(new Error('Invalid API key ' + key), { code: key });
  });
  try {
    for (const sdk of [bridge, throwing]) {
      const result = await sdk.startCameraSession({ onDiagnosticEvent: ev => logger.writeDiagnostic(ev) });
      output.push(JSON.stringify(result));
      assert.equal(result.ok, false);
      assert.ok(result.error.includes('refused the API key') && result.error.includes('.env'));
    }
  } finally {
    await bridge.shutdown();
    await throwing.shutdown();
    logger.close();
  }
  const log = fs.readFileSync(filePath, 'utf8');
  assert.ok(log.includes('sdk_error'));
  assert.ok(![...output, log].some(line => line.includes(key)), 'A credential leaked into output');
});
