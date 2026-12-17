// Use the game's simulated round QA interface with a shorter picture list.
// Build first with PLAY_DEAD_ROUND_CAPTURE=1. Never start the live SDK here.
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { execFileSync } = require('node:child_process');
const { app } = require('electron');
const { peckTime } = require('./profile.cjs').eagle;
process.env.PLAY_DEAD_NO_KEYCHAIN='1';
process.env.PLAY_DEAD_ROUND_CAPTURE='1';
process.argv.push('--mute-audio','--force-simulated','--width','1920','--height','1080');
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('force-device-scale-factor','1');
const output=path.resolve(process.env.EAGLE_SHOTS || '_/eagle/review');
const film=process.argv.includes('--film');
const bench=process.argv.includes('--bench');
const capture=async (win,app)=>{
  const wc=win.webContents;
  const js=code=>wc.executeJavaScript(code);
  const errors=[];
  wc.on('console-message',({level,message})=>{
    if(level==='error') errors.push(message);
    if(level==='error' || level==='warning') console.log(level,message);
  });
  await once(wc,'did-finish-load');
  for(let i=0;i<300 && !await js('!!window.roundQA');i++) await delay(100);
  if(!await js('window.roundQA?.hasVulture') || !wc.isAudioMuted() || !win.isVisible())
    throw Error('Expected the muted, visible round with the owned bird.');
  fs.mkdirSync(output,{recursive:true});
  const save=(name,data)=>fs.writeFileSync(path.join(output,name),data);
  if(bench) {
    await delay(1800);
    const before=os.loadavg();
    const caught=process.argv.includes('--caught');
    const results=await js(caught?'roundQA.measure("bird")':'roundQA.measure("won")');
    const parts={};
    results.changes.forEach(({phase,frame},i)=>{
      const ms=results.framesMs.slice(frame-1,(results.changes[i+1]?.frame??results.count+1)-1).sort((a,b)=>a-b);
      parts[phase]={frames:ms.length,fps:ms.length*1000/ms.reduce((a,b)=>a+b,0),
        p99:ms[Math.floor(.99*ms.length)], worst:ms.at(-1)};
    });
    save(caught?'performance-caught.json':'performance.json',JSON.stringify({...results,parts,before,after:os.loadavg()},null,2));
    console.log(results.outcome,results.visibility,results.drawingBuffer,parts);
    if(results.outcome!==(caught?'failed':'passed')||results.drawingBuffer.join()!=='1920,1080'||
        results.visibility.join()!=='visible'||(caught&&!parts.flustered)||errors.length) throw Error('Invalid run');
    return app.quit();
  }
  const frames=[], stills=[
    ['land',.44,'wings-spread'],['land',.87,'flare'],['land',1.14,'landing'],['land',1.29,'snow'],['land',1.47,'settling'],['land',2.45,'standing'],
    ['land',7.89,'hop'],['land',11.8,'approach'],['stare_1',1.1,'stare-close'],['stare_1',1.82,'membrane'],
    ['blink_break',4.8,'scan'],['stare_2',.65,'stare-right'],['fly',3.3,'leaving'],['fly',7.32,'lift'],
    ['flustered',.18,'dive'],['flustered',peckTime,'attack-peck'],['flustered',.35,'glass'],['flustered',.47,'recoil'],['flustered',.7,'blush'],['flustered',1.22,'after'],
  ];
  let count=0;
  const temp=path.resolve('_/eagle/frames');
  if(film) fs.mkdirSync(temp,{recursive:true});
  for(const route of ['won','bird']) {
    if(route==='bird') await js('roundQA.returnToConsent()');
    await js('roundQA.prepare("'+route+'")');
    let state,prev,skip=180;
    for(let i=0;i<1500;++i) {
      state=await js('roundQA.take('+skip+')');
      const {phase,elapsed:t,metrics}=state;
      if(phase!==prev) console.log(route,phase,state.frame,t,metrics?.eyeDistance);
      prev=phase;
      if(phase==='result') break;
      if(!['land','stare_1','blink_break','stare_2','fly','flustered'].includes(phase)) {
        skip=phase==='rest'?Math.max(1,Math.floor((7-t)*30)):60;
        continue;
      }
      if(route==='bird' && phase!=='flustered') {
        skip=phase==='stare_2'?(t>2.65?1:10):30;
        continue;
      }
      const shots=stills.filter(([key,time,name])=>key===phase && t+.0001>=time && !frames.some(f=>f.stills.includes(name)));
      const stride=phase==='flustered'||(phase==='land'&& (t<2.1||(t>7.5&&t<8.5))) ||
          (phase==='fly'&&t>6.48)|| (phase.startsWith('stare')&& t>1.55 && t<2.05) ? 1 :
        phase==='blink_break'?6:4;
      skip=film?stride:(phase==='flustered'?1:7);
      const next=stills.find(([key,time])=>key===phase&&time>t+.0001);
      if(next) skip=Math.min(skip,Math.max(1,Math.ceil((next[1]-t)*30-.001)));
      // A 30 Hz output frame spans two simulation ticks. The failure can
      // start on either tick. Seek exactly to the 60 Hz beak contact.
      if(phase==='flustered' && t<peckTime-.0001)
        skip=Math.min(skip,Math.round((peckTime-t)*60)/2);
      if(shots.some(([,,name])=>name==='attack-peck') && Math.abs(t-peckTime)>.0001)
        throw Error('Missed the contact tick');
      if(!film&&!shots.length) continue;
      const image=await wc.capturePage();
      if(image.getSize().width!==1920||image.getSize().height!==1080) throw Error('Wrong resolution');
      for(const [,,name] of shots) {
        console.log(name, t, metrics);
        save(name+'.png',image.toPNG());
      }
      frames.push({route,...state,stills:shots.map(a=>a[2])});
      if(film) fs.writeFileSync(path.join(temp,String(count++).padStart(4,'0')+'.jpg'),image.toJPEG(95));
    }
    if(state.outcome!==(route==='won'?'passed':'failed')) throw Error('Wrong verdict');
  }
  if(errors.length) throw Error(errors.join('\n'));
  if(frames.flatMap(f=>f.stills).length!==stills.length) throw Error('Incomplete picture list');
  save('frames.json',JSON.stringify(frames,null,2));
  if(film) {
    if(count>=600) throw Error('The review cut must be under 20 seconds');
    const ff=(...args)=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...args]);
    const options=['-an','-vcodec','libx264','-threads','5','-pix_fmt','yuv420p','-movflags','+faststart'];
    const file=path.join(output,'round-1080.mp4');
    ff('-framerate','30','-i',path.join(temp,'%04d.jpg'),'-frames:v',String(count),...options,'-crf','16',file);
    ff('-i',file,'-vf','scale=1280:720',...options,'-crf','19',path.join(output,'round-720.mp4'));
  }
  app.quit();
};
// Substitute only the pictures driver, leaving the app, scene, rules and QA clock intact.
const driver=require.resolve('../capture-bear-round.cjs');
require(driver);
require.cache[driver].exports=capture;
require('../../src/main/main.cjs');
