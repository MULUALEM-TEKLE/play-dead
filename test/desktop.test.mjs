import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { HOWTO_URL } from '../src/howto.cjs';
import { requestCameraPermission } from '../src/main/camera-permission.cjs';
import { MainSdkBridge } from '../src/main/sdk-bridge.cjs';

test('only macOS prompts for permission, and a denial stops before SDK startup', async () => {
  const prompts = [];
  const preferences = status => ({
    getMediaAccessStatus: kind => {
      assert.equal(kind, 'camera');
      return status;
    },
    askForMediaAccess: async kind => { prompts.push(kind); return true; },
  });
  assert.ok(await requestCameraPermission({}, 'linux'));
  for (const platform of ['win32', 'darwin']) {
    for (const status of ['denied', 'restricted']) {
      assert.equal(await requestCameraPermission(preferences(status), platform), false);
    }
    assert.ok(await requestCameraPermission(preferences('granted'), platform));
    assert.ok(await requestCameraPermission(preferences('not-determined'), platform));
  }
  assert.deepEqual(prompts, ['camera']);
  const bridge = new MainSdkBridge(randomUUID(), () => assert.fail('SDK must remain stopped'));
  const result = await bridge.startCameraSession({ requestCameraPermission: async () => false });
  assert.equal(result.errorCode, 'PERMISSION_DENIED');
  await bridge.shutdown();
});

test('the consent link and both written guides use the configured HTTPS destination', () => {
  const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  assert.equal(new URL(HOWTO_URL).protocol, 'https:');
  assert.match(read('src/renderer/index.html'), /id="howto" target="_blank" rel="noopener noreferrer"/);
  for (const file of ['README.md', 'docs/DEV-POST.md']) {
    const doc = read(file);
    assert.ok(doc.includes('[How it works / set your key][howto]'));
    assert.ok(doc.split(/\r?\n/).includes('[howto]: ' + HOWTO_URL), 'Run pnpm run sync:howto');
  }
});

test('main keeps secrets private and opens only the setup URL without a live session', async t => {
  // Stub the desktop boundary before loading main. No real window, Keychain,
  // user .env, SDK connection or browser should be involved in this test.
  const require = createRequire(import.meta.url);
  const key = randomUUID(), opened = [], handlers = new Map();
  let serve, openWindow;
  const electron = {
    app: { whenReady: async () => {}, on() {} },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), on() {} },
    protocol: { registerSchemesAsPrivileged() {}, handle: (_, fn) => { serve = fn; } },
    shell: { openExternal: async url => { opened.push(url); } },
    BrowserWindow: class {
      webContents = { on() {}, setAudioMuted() {}, setWindowOpenHandler(fn) { openWindow = fn; } };
      on() {}
      once() {}
      loadURL() {}
    },
  };
  const id = require.resolve('electron');
  require.cache[id] = { exports: electron, loaded: true };
  t.after(() => { delete require.cache[id]; });
  t.mock.method(require('../src/main/presage-key.cjs'), 'loadPresageKey', () => ({ key, source: 'file' }));
  t.mock.method(MainSdkBridge.prototype, 'getSdkVersion', () => 'stub');
  const start = t.mock.method(MainSdkBridge.prototype, 'startCameraSession', () => assert.fail('Camera opened'));
  require('../src/main/main.cjs');
  await Promise.resolve();

  const boot = handlers.get('playdead:getBootConfig')();
  assert.equal(boot.hasApiKey, true);
  assert.equal(boot.keySource, 'file');
  assert.ok(!JSON.stringify(boot).includes(key));
  for (const name of ['.env', '.ENV', '%2eenv', '.env.example', 'assets/%2e%2e%5c.env', '_/private/session.json']) {
    assert.equal((await serve({ url: 'playdead://app/' + name })).status, 403);
  }
  for (const name of ['src/renderer/index.html', 'src/renderer/styles.css', 'assets/sound/sounds.json', 'assets/valley/froth.webp']) {
    assert.equal((await serve({ url: 'playdead://app/' + name })).status, 200);
  }
  for (const url of [HOWTO_URL, HOWTO_URL + '?other', 'https://example.org', 'file:///private']) {
    assert.deepEqual(openWindow({ url }), { action: 'deny' });
  }
  assert.deepEqual(opened, [HOWTO_URL]);
  assert.equal(start.mock.callCount(), 0);
});
