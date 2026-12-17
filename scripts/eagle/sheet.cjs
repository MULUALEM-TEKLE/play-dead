// Local, muted review of the exported glTF. No game, SDK or device permissions.
const { app, BrowserWindow } = require('electron');
const { build } = require('esbuild');
const fs = require('node:fs');
const path = require('node:path');
const work = path.resolve('_/eagle');
const out = path.resolve(process.env.EAGLE_SHOTS || work);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor','1');
app.whenReady().then(async () => {
  fs.mkdirSync(work, { recursive:true });
  fs.mkdirSync(out, { recursive:true });
  await build({entryPoints:['scripts/eagle/sheet.mjs'],bundle:true,outfile:path.join(work,'sheet.js')});
  const html = path.join(work,'sheet.html');
  fs.writeFileSync(html,`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; img-src blob: data:; connect-src blob:"><canvas></canvas><script src="sheet.js"></script>`);
  const timing=process.argv.includes('--bench');
  const win = new BrowserWindow({ show:timing, width:1920,height:1080,useContentSize:true,
    webPreferences:{sandbox:true, partition:'eagle-review'} });
  const wc = win.webContents;
  wc.setAudioMuted(true);
  wc.session.setPermissionRequestHandler((_,__,done)=>done(false));
  wc.session.webRequest.onBeforeRequest((d,finish)=>finish({cancel:! /^(file|blob|data):/.test(d.url)}));
  wc.on('console-message', ({message,level})=> console.log(level, message));
  await win.loadFile(html);
  const bytes = fs.readFileSync(process.env.EAGLE_ASSET || 'assets/own/eagle.glb').toString('base64');
  const js = code=>wc.executeJavaScript(code);
  const views = await js('setup("'+bytes+'")');
  if(timing) {
    const os=require('node:os');
    const stats={before:os.loadavg(),cores:os.cpus().length,...await js('benchmark()'),after:os.loadavg()};
    console.log(stats);
    fs.writeFileSync(path.join(out,'isolated.json'),JSON.stringify(stats,null,2));
    win.destroy();
    return app.quit();
  }
  for (const [name,args] of Object.entries(views)) {
    if (process.env.ONLY && !new RegExp(process.env.ONLY).test(name)) continue;
    const url = await js('frame(...'+JSON.stringify(args)+')');
    fs.writeFileSync(path.join(out,name+'.png'),Buffer.from(url.split(',')[1],'base64'));
  }
  win.destroy();
  app.quit();
}).catch(e=>{ console.error(e); app.exit(1); });
