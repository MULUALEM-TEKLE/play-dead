'use strict';

// Development viewer only. Read the local source once, straight into memory.
// No game boot, camera, SDK, server, persistent session or packaged asset.
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { build } = require('esbuild');

app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const root = path.resolve(__dirname, '../..');
const temp = path.join(root, '_/vulture');
const source = process.env.VULTURE_PATH || path.join(os.homedir(),
  'work-stuff/animal-library/models/buzzard-stylized/buzzard-stylized.glb');

async function main() {
  if (app.isPackaged) throw new Error('Local development only');
  if (!fs.existsSync(source)) throw new Error('Set VULTURE_PATH to your licensed local buzzard file.');
  const capture = process.argv.includes('--capture');
  const preview = process.argv.includes('--preview');
  const when = new Date();
  const stamp = new Date(+when - when.getTimezoneOffset()*60000).toISOString()
    .slice(0,19).replace(/[-:]/g,'').replace('T','-');
  const dir = capture ? path.join(root, '_/shots', stamp + '-vulture') : temp;
  fs.mkdirSync(dir, { recursive: true });
  await build({ entryPoints: [path.join(__dirname,'viewer.mjs')], bundle: true,
    outfile: path.join(temp,'viewer.js'), platform: 'browser' });
  const file = path.join(temp, 'index.html');
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src blob: data:; connect-src blob:">
    <title>Play Dead · Vulture</title><style>body{margin:0;background:#172634}canvas{width:100vw;height:100vh;display:block;object-fit:contain}</style>
    <canvas></canvas><script src="./viewer.js"></script>`);
  const win = new BrowserWindow({ width: 1920, height: 1080, useContentSize: true, show: !preview,
    webPreferences: { partition: 'vulture-preview', sandbox: true, contextIsolation: true, nodeIntegration: false } });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.session.setPermissionRequestHandler((_, __, done) => done(false));
  wc.session.webRequest.onBeforeRequest((details, done) => done({ cancel: !/^(file|blob|data):/.test(details.url) }));
  let error;
  wc.on('console-message', ({level, message}) => {
    if (level === 'error') error = message;
    console.log(level, message);
  });
  await win.loadFile(file);
  const run = async code => {
    const value = await wc.executeJavaScript(code);
    if (error) throw new Error(error);
    return value;
  };
  const stats = await run(`init("${fs.readFileSync(source).toString('base64')}")`);
  console.log('Vulture', stats);
  if (!preview && !capture) {
    await run('play()');
    return;
  }
  const report = { stats, stills: {} };
  if (capture) {
    if (!win.isVisible()) throw new Error('Window is hidden');
    report.load = os.loadavg();
    report.perf = await run('benchmark()');
    console.log('Performance', report.perf);
    if (!win.isVisible() || !report.perf.visible || report.perf.size !== '1920x1080') throw new Error('Invalid timing run');
    report.motion = await run('measure()');
    console.log('Motion', report.motion);
    const { main, surprised, heightMm, minWingMm, minTailMm } = report.motion;
    if ([main,surprised].some(run => run.jumpMm > 5 || run.plantedDriftMm > 1) ||
        Math.abs(heightMm-1000)>15 || Math.min(minWingMm,minTailMm)<4) {
      throw new Error('Motion or clearance check failed');
    }
  }
  const stills = preview && process.env.VULTURE_SHOTS ? JSON.parse(process.env.VULTURE_SHOTS) :
    [['standing',3.03], ['side',3.03], ['lean',5.66], ['open',1.94]];
  for (const [view,t,blinkAt] of stills) {
    if (!/^[a-z0-9_-]+$/i.test(view) || !Number.isFinite(t) || (blinkAt != null && !Number.isFinite(blinkAt)))
      throw new Error('Invalid still');
    const { png, info } = await run(`still(${JSON.stringify(view)},${t},${blinkAt ?? 'Infinity'})`);
    if (view === 'lean' && Math.abs(info.eyeDistance-0.40)>0.001) throw new Error('Wrong eye distance');
    report.stills[view] = info;
    fs.writeFileSync(path.join(dir, view + '.png'), Buffer.from(png.split(',')[1], 'base64'));
    console.log(view, info);
  }
  if (capture) {
    const file = path.join(dir, 'vulture.mp4');
    const encoder = spawn('ffmpeg', ['-hide_banner','-loglevel','error','-f','image2pipe','-r','30','-i','-',
      '-an','-c:v','libx264','-crf','15','-pix_fmt','yuv420p','-movflags','+faststart',file],
      { stdio:['pipe','ignore','inherit'] });
    const closed = once(encoder, 'close');
    try {
      for (let i = 0; i < 360; ++i) {
        const jpg = await run(`frame(${i}/30)`);
        if (!encoder.stdin.write(Buffer.from(jpg.split(',')[1],'base64'))) await once(encoder.stdin,'drain');
      }
    } finally {
      encoder.stdin.end();
    }
    if ((await closed)[0] !== 0) throw new Error('Film encoding failed');
    execFileSync('ffmpeg', ['-loglevel','error','-i',file,'-vf','fps=2,scale=480:270,tile=4x6:padding=3',
      '-frames:v','1','-q:v','2',path.join(dir,'sheet.jpg')]);
    const reaction = [];
    for (const t of [5.88,6.26,6.68,7.49]) {
      const jpg = await run(`frame(${t},5.88)`);
      reaction.push(Buffer.from(jpg.split(',')[1],'base64'));
    }
    execFileSync('ffmpeg', ['-loglevel','error','-f','image2pipe','-i','-','-vf','scale=960:540,tile=2x2:padding=3',
      '-frames:v','1','-q:v','2',path.join(dir,'reaction.jpg')], { input:Buffer.concat(reaction) });
  }
  fs.writeFileSync(path.join(dir,'metrics.json'), JSON.stringify(report,null,2));
  console.log(dir);
  await run('dispose()');
  win.close();
  app.quit();
}
app.on('window-all-closed', () => app.quit());
app.whenReady().then(main).catch(e => { console.error(e); app.exit(1); });
