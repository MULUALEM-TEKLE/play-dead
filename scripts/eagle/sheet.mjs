import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { eagleActor } from './actor.mjs';
import { VisitDirector } from '../../src/scene/vulture-visit.mjs';
const scene = new T.Scene();
const renderer = new T.WebGLRenderer({canvas:document.querySelector('canvas'),antialias:true,preserveDrawingBuffer:true});
const camera = new T.OrthographicCamera(-1,1,1,-1,.01,12);
const v = (...a)=>new T.Vector3(...a);
renderer.setSize(1440,1080);
renderer.toneMapping = T.AgXToneMapping;
renderer.toneMappingExposure = 1.18;
renderer.setClearColor(0x637581);
scene.add(new T.HemisphereLight('#e5f1ff','#dbc6b1',1.22));
for (const [dir,color,power] of [[[2,4,3],0xffebce,2.4],[[-3,1,1],0xcce3ff,1.3],[[-1,3,-4],0xffe6bd,3.8]]) {
  const light = new T.DirectionalLight(color,power);
  light.position.set(...dir);
  scene.add(light);
}
let root, mixer, clips, source;
window.setup = async bytes=>{
  const gltf = await new GLTFLoader().parseAsync(Uint8Array.from(atob(bytes),c=>c.charCodeAt(0)).buffer,'');
  source = gltf;
  root = gltf.scene;
  root.traverse(n=>{
    if (!n.isMesh) return;
    n.frustumCulled = false;
    if (n.material.map) n.material.map.anisotropy=8;
  });
  scene.add(root);
  clips = gltf.animations;
  mixer = new T.AnimationMixer(root);
  const views = {};
  for (const a of [0,45,90,135,180,225,270,315]) views['turn-'+String(a).padStart(3,'0')]=[null,0,a,5];
  return Object.assign(views,{
    '01-twist':['look-around',2.4,140,9],
    '02-spread':['glide-in',0,20,60],
    '03-fold':['idle-breathe',0,85,5],
    '04-crouch':['hop',.22,41,9],
    '05-peck':['attack',.3,30,10],
    '06-flare':['flare-and-land',.8,-25,0],
    '07-puff':['blush-ruff-puff',.44,30,8,'Head',.51],
    '08-blink':['blink',.13,55,0,'Eye_L',.19],
    '09-third':['third-lid-blink',.11,65,0,'Eye_L',.19],
    '10-takeoff':['take-off',.84,142,40],
    'wing-01-fold':['flare-and-land',111/60,120,23,'Hips',1.23],
    'wing-02-late':['flare-and-land',129/60,65,21,'Hips',1.12],
    'wing-03-close':['flare-and-land',102/60,0,9,'Hips',1.55],
    'wing-04-land':['flare-and-land',69/60,0,8,'Hips',1.95],
    'wing-05-hop':['hop',32/60,0,7,'Hips',1.35],
    'wing-06-back':['hop',46/60,141,22,'Hips',1.15],
    'wing-07-flap':['take-off',74/60,164,45,'Hips',1.91],
    'wing-08-tip':['take-off',74/60,15,-42,'Hips',1.88],
    'wing-09-air':['take-off',65/60,180,69,'Hips',1.95],
    'wing-10-peck':['attack',11/60,155,40,'Hips',1.51],
    'eye':[null,0,62,1,'Eye_L',.155],
    'other-eye':[null,0,-62,1,'Eye_R',.155],
    'portrait':[null,0,20,4,'Head',.31],
    'foot':[null,0,25,18,'Foot_L',.28],
  });
};
window.frame = (clip,t,yaw,pitch,bone,height)=>{
  mixer.stopAllAction();
  if (clip) {
    const action = mixer.clipAction(T.AnimationClip.findByName(clips,clip));
    action.setLoop(T.LoopOnce,1);
    action.clampWhenFinished=true;
    action.play();
    mixer.setTime(t);
  }
  root.updateMatrixWorld(true);
  const dir = v(0,0,1).applyEuler(new T.Euler(-pitch*Math.PI/180,yaw*Math.PI/180,0,'YXZ'));
  camera.position.copy(dir).multiplyScalar(5);
  camera.lookAt(0,0,0);
  camera.updateMatrixWorld();
  const box = new T.Box3(), p=v();
  root.traverse(n=>{
    if (!n.isMesh) return;
    for (let i=0; i<n.geometry.attributes.position.count; ++i) {
      n.getVertexPosition(i,p).applyMatrix4(n.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
      box.expandByPoint(p);
    }
  });
  const size=box.getSize(v());
  const h=height || Math.max(size.y,size.x*.75)*1.12;
  const centre=bone ? root.getObjectByName(bone).getWorldPosition(v()) : box.getCenter(v()).applyMatrix4(camera.matrixWorld);
  camera.position.copy(centre).addScaledVector(dir,5);
  Object.assign(camera,{top:h/2,bottom:-h/2,left:-h*2/3,right:h*2/3});
  camera.updateProjectionMatrix();
  renderer.render(scene,camera);
  return renderer.domElement.toDataURL();
};

// Warmed throughput including the shadow pass and the dynamic strands.
// Drain the queue at each batch boundary, never read pixels in timed runs.
window.benchmark=async ()=>{
  renderer.setSize(1920,1080);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  const light=scene.children.find(n=>n.isDirectionalLight);
  light.castShadow=true;
  light.shadow.mapSize.set(1024,1024);
  Object.assign(light.shadow.camera,{left:-1.6,right:1.6,bottom:-1.6,top:1.6});
  const reflection=new T.WebGLCubeRenderTarget(128);
  const clock={value:0};
  const actor=eagleActor(source,{
    uWinter:{value:reflection.texture}, uTime:clock,
    uSunDir:{value:v(.31,.48,-.82)}, uSunColor:{value:v(2.4,1.8,1.1)},
    uFillDir:{value:v(-.28,-.56,.78)},uFillColor:{value:v(.9,1,1.3)},
  });
  const cam=new T.PerspectiveCamera(58,16/9,.03,80);
  cam.position.set(-.135,.223,1.206);
  // Run the same director as the game, substituting a small flat patch of
  // snow and omitting the scenery. Include the director's CPU cost.
  const stage={
    camera:cam, time:0, state:{gaze:v()}, poseState:{}, sunLight:{target:{position:v()},position:v()},
    sunOffset:v(), _once:()=>{}, _cues:[],
    env:{emitSnowPuff:()=>{},trail:{heightHere:()=>.0065,paws:[v(),v()],stamp:()=>{}}},
  };
  const director=new VisitDirector(actor,stage);
  const gl=renderer.getContext();
  const extension=gl.getExtension('WEBGL_debug_renderer_info');
  const gpu=extension?gl.getParameter(extension.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);
  async function drain() {
    const sync=gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE,0);
    gl.flush();
    while(true) {
      await new Promise(resolve=>setTimeout(resolve,1));
      const state=gl.clientWaitSync(sync,0,0);
      if(state===gl.WAIT_FAILED) throw Error('Fence failed');
      if(state!==gl.TIMEOUT_EXPIRED) break;
    }
    gl.deleteSync(sync);
  }
  const samples=[];
  for(const name of ['warmup','landing','stare','departure','attack','stare','landing','attack','departure']) {
    const count=name==='warmup'?48:name==='attack'?96:120;
    const phase=({stare:'stare_1',departure:'fly',attack:'flustered'})[name]||'land';
    const failedStare=phase==='flustered'?{phase:'stare_2',elapsed:3}:null;
    const startTime=phase==='fly'?6.65:0;
    for(let i=0;i<60;i++) director.step(1/60,{phase:failedStare?'stare_2':phase,phaseElapsed:failedStare?3:startTime});
    await drain();
    const start=performance.now();
    let update=0;
    for(let i=0;i<count;i++) {
      const a=performance.now();
      clock.value=stage.time+=1/60;
      director.step(1/60,{phase,phaseElapsed:startTime+i/60,failedStare});
      update+=performance.now()-a;
      renderer.render(scene,cam);
    }
    await drain();
    const ms=(performance.now()-start)/count;
    samples.push({name,count,ms,updateMs:update/count,calls:renderer.info.render.calls,
      triangles:renderer.info.render.triangles});
  }
  const result={gpu,visible:document.visibilityState,size:renderer.getDrawingBufferSize(new T.Vector2()).toArray(),
    stats:actor.stats,samples};
  actor.dispose();
  reflection.dispose();
  renderer.dispose();
  return result;
};
