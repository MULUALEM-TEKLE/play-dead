// Run the actual visit director and exported clips in Node. Strip image
// references in memory because this test needs only geometry and joints.
import fs from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VisitDirector } from '../../src/scene/vulture-visit.mjs';
import { eagleActor } from './actor.mjs';
import contacts from '../../src/scene/eagle-sound-contacts.json' with { type: 'json' };
const file=fs.readFileSync('assets/own/eagle.glb');
const n=file.readUInt32LE(12);
const doc=JSON.parse(file.subarray(20,20+n));
doc.images=[];
doc.textures=[];
doc.materials.forEach(mat=>{
  delete mat.normalTexture;
  delete mat.pbrMetallicRoughness.baseColorTexture;
});
file.fill(32,20,20+n);
file.write(JSON.stringify(doc),20);
const gltf=await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset,file.byteOffset+file.length),'');
for (const clip of gltf.animations.filter(c=>c.name.endsWith('blink'))) {
  if(!clip.tracks.length || clip.tracks.some(t=>!/^(Upper|Lower|Third)Lid_/.test(t.name)))
    throw Error('Non-lid channel in '+clip.name);
}
const actor=eagleActor(gltf,{});
const v=(...p)=>new T.Vector3(...p);
const camera=new T.PerspectiveCamera(58,16/9,.03,80);
camera.position.set(-.135,.223,1.206);
const height=+process.env.HEIGHT || .0065;
const puffs=[];
const stage={ camera, state:{gaze:v()}, poseState:{}, sunLight:{target:{position:v()},position:v()}, sunOffset:v(),
  _once:()=>{},_cues:[],time:0, env:{emitSnowPuff:point=>puffs.push({at:stage.time,y:point.y}),trail:{heightHere:()=>height,paws:[v(),v()],stamp:()=>{}}} };
const visit=new VisitDirector(actor,stage);
const {mesh,peckTime}=actor;
const pos=mesh.geometry.attributes.position;
let hook=-1;
for(let i=0;i<pos.count;++i) {
  if(pos.getZ(i)>.37 && (hook<0||pos.getY(i)<pos.getY(hook))) hook=i;
}
if(hook<0) throw Error('Missing bill tip');
function step(snap) {
  stage.time+=1/60;
  visit.step(1/60,snap);
  camera.updateMatrixWorld();
}
// Hold the clip fixed, then move the rib cage across both extremes of
// the breathing cycle. The same test with an unstabilised skull drifts.
function landmark(clock) {
  actor.set(5.9,Infinity,{clock});
  const { Head,Spine3 }=actor.motion.bones;
  return [Head.getWorldPosition(v()),Spine3.getWorldPosition(v()),Head.getWorldQuaternion(new T.Quaternion())];
}
const [head,chest,rot]=landmark(Math.PI/5.4);
const [head2,chest2,rot2]=landmark(3*Math.PI/5.4);
const drift=head.distanceTo(head2)*1000, breath=chest.distanceTo(chest2)*1000;
const angle=T.MathUtils.radToDeg(rot.angleTo(rot2));
console.log('Breath excursion in mm', {drift,breath}, 'skull rotation in degrees',angle);
if (breath<3||drift>=1.5||angle>.4) throw Error('Head stabilisation failed');
for(let i=0;i<180;i++) step({phase:'land',phaseElapsed:i/60});
function groundCheck(name) {
  actor.root.updateMatrixWorld(true);
  const node=actor.root.getObjectByName(name);
  const points=node.geometry.attributes.position;
  let low=Infinity, below=0;
  const xyz=v();
  for(let i=0;i<points.count;i++) {
    const y=node.getVertexPosition(i,xyz).applyMatrix4(node.matrixWorld).y-height;
    low=Math.min(low,y);
    if (y<0) below++;
  }
  console.log(name, 'low in mm',low*1000, 'buried',below,'of',points.count);
  if (low>0 || low<-.009 || below>points.count*.3) throw Error(name+' failed ground contact');
}
console.log('Landing puffs', puffs);
// stage.time includes the first tick, when the land clip is at zero.
if(puffs.length!==2 || puffs.some(p=>Math.abs(p.y-height)>1e-5 || Math.abs(p.at-1/60-contacts.land)>1/60))
  throw Error('Landing contact failed');
groundCheck('Scutes');
groundCheck('Talon');
const {Foot_L,Foot_R,LowerLid_L}=actor.motion.bones;
const plants=[Foot_L,Foot_R].map(foot=>[foot,foot.getWorldPosition(v())]);
let blinking=0;
for(let i=180;i<=330;i++){
  step({phase:'land',phaseElapsed:i/60});
  for(const [foot,plant] of plants) {
    if(plant.distanceTo(foot.getWorldPosition(v()))>.0002) throw Error('Bow displaced '+foot.name);
  }
  if(LowerLid_L.quaternion.angleTo(new T.Quaternion())>.003) blinking++;
}
console.log('Bow blink frames at 60 Hz',blinking);
if(blinking<16||blinking>20) throw Error('Stretched or missing blink');
for(let i=331;i<=570;i++) step({phase:'land',phaseElapsed:i/60});
if(puffs.length!==4) throw Error('Missing hop contact');
console.log('After hop');
groundCheck('Scutes');
groundCheck('Talon');
for(const phase of ['stare_2','stare_1']){
  for(let i=0;i<120;i++) step({phase,phaseElapsed:1+i/60});
  const frames=[];
  for(let i=0;i<=54;i++) {
    step({phase:'flustered',phaseElapsed:i/60,failedStare:{phase,elapsed:3}});
    const tip=mesh.getVertexPosition(hook,v()).applyMatrix4(mesh.matrixWorld);
    const d=tip.distanceTo(camera.position);
    tip.project(camera);
    frames.push({i,d,x:Math.round(960*(1+tip.x)),y:Math.round(540*(1-tip.y))});
  }
  const impact=frames.reduce((a,b)=>a.d<b.d?a:b);
  const mark=frames[Math.round(60*peckTime)];
  console.log(phase, 'closest approach',impact, 'crack cue', mark);
  if(Math.abs(impact.i/60-peckTime)>.017 || Math.hypot(mark.x-960,mark.y-454)>32)
    throw Error('Hook and crack are out of register');
}
const joints=actor.mesh.skeleton.bones;
const wrists=['Wrist_L','Wrist_R'].map(name=>joints.indexOf(actor.motion.bones[name]));
const run=[['land',13],['stare_1',4],['blink_break',10],['stare_2',6],['fly',9]];
for(const hz of [48,60]){
  let prev,prior;
  const worst={};
  const balance={landing:[],hop:[],departure:[]};
  for(const [phase,duration] of run) for(let j=0;j<hz*duration;j++){
    const phaseElapsed=j/hz;
    stage.time+=1/hz;
    const state=visit.step(1/hz,{phase,phaseElapsed});
    const pos=joints.map(b=>v().setFromMatrixPosition(b.matrixWorld));
    // A balance correction changes which wrist is higher, even on level
    // ground. Use the visit clock because the director stretches the hop.
    const offset=1000*(pos[wrists[0]].y-pos[wrists[1]].y);
    if(state.clip>=1 && state.clip<2) balance.landing.push(offset);
    if(state.clip>=3 && state.clip<4.2) balance.hop.push(offset);
    if(state.clip>=10.15) balance.departure.push(offset);
    if(prior) for(const [i,p] of pos.entries()){
      const spike=p.clone().addScaledVector(prev[i],-2).add(prior[i]).length()*1000;
      if(!worst[phase]||spike>worst[phase].spike) worst[phase]={
        spike:+spike.toFixed(3),time:+phaseElapsed.toFixed(3),clip:+state.clip.toFixed(3),name:joints[i].name};
    }
    prior=prev; prev=pos;
  }
  console.log(hz,worst);
  if(Object.values(worst).some(p=>p.spike>=10)) throw Error('Visit discontinuity');
  for(const [part,values] of Object.entries(balance)){
    const lo=Math.min(...values), hi=Math.max(...values);
    console.log(hz,part,'left minus right wrist height in mm',lo.toFixed(2),hi.toFixed(2));
    if(!(lo < -10 && hi > 10)) throw Error('Missing wing correction on '+part);
  }
  for(const phase of ['stare_1','stare_2']){
    const poses=[];
    for(let i=0;i<Math.floor(hz*1.6);i++){
      stage.time+=1/hz;
      visit.step(1/hz,{phase:'flustered',phaseElapsed:i/hz,failedStare:{phase,elapsed:3}});
      poses.push(joints.map(b=>v().setFromMatrixPosition(b.matrixWorld)));
    }
    let peak=0,who;
    for(let i=2;i<poses.length;i++) for(const [j,p] of poses[i].entries()){
      const spike=p.clone().addScaledVector(poses[i-1][j],-2).add(poses[i-2][j]).length()*1000;
      if(spike>peak) {peak=spike; who=[joints[j].name,(i-1)/hz];}
    }
    console.log(phase,hz,'attack',peak,who);
    if(peak>=10) throw Error('Attack discontinuity');
  }
}
actor.dispose();
