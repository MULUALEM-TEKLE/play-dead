'use strict';
// One still of the Start Check with simulated input (never the camera):
// PLAY_DEAD_NO_KEYCHAIN=1 PLAY_DEAD_START_CHECK_CAPTURE=<out.png> pnpm run start:muted --force-simulated --width 1280 --height 800 --force-device-scale-factor=1
const fs = require('node:fs');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

module.exports = async function captureStartCheck(win, app, out) {
  const wc = win.webContents;
  const js = code => wc.executeJavaScript(code);
  await once(wc, 'did-finish-load');
  for (let i = 0; i < 300; i++) {
    if (await js("!document.getElementById('btn-start-simulated').disabled")) break;
    await delay(100);
  }
  await js("document.getElementById('btn-start-simulated').click()");
  for (let i = 0; i < 200 && !(await js('window.__playDeadDebug.getState().baselineReady')); i++) await delay(100);
  await delay(600);
  fs.writeFileSync(out, (await wc.capturePage()).toPNG());
  console.log('[start-check] saved', out);
  app.quit();
};
