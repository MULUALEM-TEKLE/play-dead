// The visit owns the rules, clock, ground contacts and camera. Map its clock
// onto local eagle clips so a replay and a fresh visit seek the same pose.
import * as T from 'three';
import { buildBearStrands } from '../../src/scene/shell-fur.mjs';

import birds from './profile.cjs';
const profile=birds.eagle;
const { clips, bones: joint, peckTime }=profile;
const { smootherstep: ease, degToRad: rad } = T.MathUtils;
const v = (...p)=>new T.Vector3(...p);
const horizontal = v(1,0,0);
const sides = ['L','R'];

function sampler(gltf, bones) {
  const clips = new Map(gltf.animations.map(clip=>[clip.name,clip.tracks.map(track=>{
    const [key,property] = track.name.split('.');
    const target = bones[key][property];
    return { key, target, read:track.createInterpolant(), value:target.clone() };
  })]));
  return (name,time,weight=1,match=null)=>{
    if (weight<=0) return;
    for (const {key,target,read,value} of clips.get(name)) {
      if (match && !match.test(key)) continue;
      value.fromArray(read.evaluate(time));
      if (weight>=1) target.copy(value);
      else if (target.isQuaternion) target.slerp(value,weight);
      else target.lerp(value,weight);
    }
  };
}

function dress(node,light,flush) {
  const mat = node.material;
  node.frustumCulled=false;
  node.castShadow=node.receiveShadow=!mat.transparent;
  if (mat.map) mat.map.anisotropy=8;
  if (mat.name==='Iris') {
    mat.emissiveMap=mat.map;
    mat.emissive.setScalar(.23);
  }
  if (mat.name==='Nictitans') {
    node.renderOrder=2;
    mat.depthWrite=false;
  }
  if (mat.name==='Cornea') {
    node.renderOrder=1;
    mat.depthWrite=false;
    mat.onBeforeCompile=shader=>{
      shader.uniforms.winter=light.uWinter;
      shader.fragmentShader='uniform samplerCube winter;\n'+shader.fragmentShader.replace(
        '#include <opaque_fragment>',`
        vec3 viewRay = normalize(vViewPosition);
        vec3 reflected = inverseTransformDirection(reflect(-viewRay,normal),viewMatrix);
        float sky = smoothstep(-.1,.38,reflected.y);
        vec3 glass = textureCube(winter,reflected,0.5).rgb;
        float spark = pow(max(dot(reflected,normalize(vec3(.24,.57,.79))),0.),160.);
        outgoingLight = glass*(.27+.54*sky)+vec3(1.7,1.52,1.33)*spark;
        diffuseColor.a = .115+.21*sky+.53*spark;
        #include <opaque_fragment>`);
    };
  }
  if (mat.name!=='Mantle' && mat.name!=='Scutes') return;
  const skin=mat.name==='Mantle';
  mat.customProgramCacheKey=()=>mat.name;
  mat.onBeforeCompile=shader=>{
    shader.uniforms.flush=flush;
    shader.vertexShader='varying vec3 bindPoint;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>','#include <begin_vertex>\n bindPoint=position;');
    shader.fragmentShader='varying vec3 bindPoint; uniform float flush;\n'+shader.fragmentShader.replace(
      '#include <color_fragment>',`#include <color_fragment>
      vec3 p=bindPoint;
      float grain=fract(52.982*fract(dot(floor(p*3100.),vec3(.069,.0058,.072))))-.5;
      ${skin ? `
      float cheek = 1.-smoothstep(.006,.048,length((p.yz-vec2(.801,.226))*vec2(1.16,.94)));
      float bill = smoothstep(.263,.34,p.z)*smoothstep(.72,.778,p.y);
      float white = smoothstep(.69,.75,p.y)*(1.-bill)*(1.-smoothstep(.225,.26,p.z));
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.77,.74,.69),white*(1.-smoothstep(.025,.19,diffuseColor.r)));
      // Warm reflected light in the white throat below the shaded bill.
      float throat = smoothstep(.54,.605,p.y)*(1.-smoothstep(.72,.80,p.y));
      float ivory = throat * smoothstep(.19,.62,diffuseColor.r) * (1.-bill);
      diffuseColor.rgb *= mix(vec3(1.),vec3(1.37,1.08,.82),ivory);
      diffuseColor.rgb *= 1.+grain*(.081+.084*bill);
      diffuseColor.rgb *= mix(vec3(1.),vec3(1.08,.32,.28),cheek*flush);
      diffuseColor.rgb *= mix(vec3(1.),vec3(1.04,.92,.72),bill);
      ` : `
      float scale = sin(p.y*1090.+p.z*65.+3.4*sin(160.*p.x));
      diffuseColor.rgb *= .89+.08*scale+.19*grain;
      `}`);
    if (skin) shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\n roughnessFactor -= .43*bill;');
  };
}

// Short down at the eyebrow and longer, wind-lifted fringing at the ruff.
// Sample the feather atlas and the same weights that deform the neck.
function down(mesh,light,puff) {
  const {position:p,normal:n}=mesh.geometry.attributes;
  const outerSkin=new Uint8Array(p.count);
  const furParamsArr=new Float32Array(p.count*4);
  const furCombArr=new Float32Array(p.count*3);
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    const d=Math.hypot(y-.836,z-.261);
    const orbit=ease(d,.017,.031);
    const cere=1-ease(z-.85*Math.max(0,y-.85),.246,.292);
    const mask=ease(y,.59,.65)*orbit*cere;
    const ruff=1-ease(y,.688,.821);
    const length=.004+.013*ruff+.004*(1-ease(z,.13,.24));
    outerSkin[i]=Number(mask>.01);
    furParamsArr.set([.73*mask,length,.1,.48],i*4);
    furCombArr.set([(2.5-1.5*ruff)*x,-.23-1.6*ruff,-1+.88*ruff],i*3);
  }
  const coat=buildBearStrands(mesh,{outerSkin,weldedNormals:n.array,furParamsArr,furCombArr,
    hasAuthoredMask:false},light,{isHeadMesh:true,rootsPerM2:176000,widthScale:.72,singleTriangle:true,puff});
  mesh.parent.add(coat.mesh);
  return coat.stats;
}

export function eagleActor(gltf,light) {
  const root=gltf.scene;
  const mesh=root.getObjectByName('Mantle');
  const flush={value:0};
  const bones=Object.fromEntries(mesh.skeleton.bones.map(b=>[b.name,b]));
  const bind=Object.values(bones).map(b=>[b,b.position.clone(),b.quaternion.clone()]);
  const sample=sampler(gltf,bones);
  // Keep the existing director's contact/eye interface. The full skeleton
  // and all exported animation channels keep their native eagle names.
  for(const s of sides) {
    bones['Bip01_'+s+'_Foot']=bones[joint.foot+s];
    bones['Bip01_'+s+'_Toe1']=bones[joint.toe+s];
    bones['BN_Eye_'+s]=bones[joint.eye+s];
  }
  let triangles=0;
  root.traverse(node=>{
    if(!node.isMesh) return;
    dress(node,light,flush);
    triangles+=node.geometry.index.count/3;
  });
  const puff={value:0};
  const fringe=down(mesh,light,puff);
  const skull=bones[joint.head], aim=new T.Quaternion(), delta=new T.Quaternion();
  const headPos=v(), q=new T.Quaternion(), baseQ=new T.Quaternion();
  const neck=Array.from({length:6},(_,i)=>bones[joint.neck+(i+1)]);

  // Convert the shared correction from world to each joint's local frame.
  function distribute(delta) {
    for(const n of neck) {
      n.parent.getWorldQuaternion(baseQ);
      q.identity().slerp(delta,1/neck.length);
      q.premultiply(aim.copy(baseQ).invert()).multiply(baseQ);
      n.quaternion.premultiply(q);
    }
  }

  function breathe(clock,amount) {
    if(amount<=0) return;
    skull.getWorldQuaternion(aim);
    skull.getWorldPosition(headPos);
    const wave=amount*Math.sin(clock*2.7);
    bones.Spine2.rotateX(.013*wave);
    bones.Spine3.rotateZ(.009*wave);
    bones.Spine3.position.z+=.003*wave;
    skull.getWorldQuaternion(q);
    delta.copy(q).slerp(aim,.85).multiply(q.invert());
    distribute(delta);
    skull.position.lerp(skull.parent.worldToLocal(headPos),.9);
  }
  function set(t,blinkAt=Infinity,visit={}) {
    root.position.set(0,0,0);
    root.quaternion.identity();
    for(const [b,p,q] of bind) {
      b.position.copy(p);
      b.quaternion.copy(q);
    }
    const age=t-blinkAt, fail=Number.isFinite(age);
    const clock=visit.clock??t;
    const rest=visit.rest??0;
    const bump=(a,b,c)=>ease(t,a,b)-ease(t,b,c);
    const flight=1-ease(t,.71,1.25)+ease(t,10.42,11.06);
    const lean=(ease(t,4.76,5.75)-ease(t,7.89,8.73))*(1-rest);
    const left=t<6.5;
    const fluster=fail ? ease(age,.31,.64)-ease(age,1.08,1.6) : 0;
    const peck=fail ? ease(age,0,peckTime)-ease(age,peckTime,.78) : 0;
    // All actions share the solved standing hocks. Start there even
    // when an upper-body action fades out to a hold.
    sample(clips.idle,0);
    if(t<2.2) {
      sample(clips.land,t);
      sample(clips.glide,t,.5*(1-ease(t,0,.33)));
    } else if(t<3) {
      sample(clips.bow,(t-2.2)*1.5);
    } else if (t<4.2) {
      const elapsed=t<3.05 ? .10+(t-3.05)*4.65/.85 :
        t<3.95 ? .10+(t-3.05)*.966 : .9694+(t-3.95)*3.9/1.87;
      sample(clips.hop,elapsed);
    } else if(t<4.76) {
      sample(clips.look,(t-4.2)*1.2,1-ease(t,4.55,4.76));
    } else if(t<8.73) {
      const enter=T.MathUtils.clamp((t-4.76)*1.13,0,1.18);
      const exit=2.55+1.20*ease(t,7.88,8.73);
      sample(clips.stare,left?enter:exit,1-rest);
      if (rest) {
        const scan=4.25*ease(t,6.35,6.65);
        sample(clips.look,scan,rest);
      }
    } else if(t<9.74) {
      sample(clips.ruffle,(t-8.73)*1.8);
    } else {
      // The last 0.41 seconds of wind-up straddle the director's change
      // from the stretched goodbye to the real-time wing beat.
      const offset=t-10.15;
      sample(clips.takeOff,.41+offset*(offset<0?4.7/2.08:1));
    }
    if(fail) {
      // Preserve the staring side through the wind-up. The exported beak
      // reaches its closest point at frame 18, the overlay's 300 ms hit.
      sample(clips.attack,age,1,/^(?!Neck|Head)/);
      sample(clips.attack,age,ease(age,0,.23),/^(Neck|Head)/);
      skull.rotateX(rad(-1.07*peck));
      skull.rotateY(rad((left?-2.78:-.8)*peck));
      sample(clips.blush,age-.27,fluster,/^(Hackle|Ruff|UpperLid|LowerLid)/);
    }
    const blink=bump(2.42,2.52,2.71)+bump(5.04,5.13,5.29)+bump(9.22,9.34,9.54);
    if(blink>0) sample(clips.blink,.13,blink);
    if(visit.membrane>0) sample(clips.third,.13,visit.membrane);
    // Small ocular refixations sit inside the two long head holds.
    const seek=(ease(t,6.08,6.093)-ease(t,6.19,6.203))
      -(ease(t,6.82,6.827)-ease(t,6.921,6.928));
    for (const side of sides) {
      const globe=bones[joint.eye+side];
      globe.rotateX(rad(2.6*lean+2.1*seek));
      globe.rotateY(rad(3.2*seek));
    }
    flush.value=fluster;
    puff.value=fluster*.38;
    // The camera is lying in the snow. From the perch the skull needs
    // an extra downward pitch before the baked close inspection begins.
    const tip=(1-lean)*(1-flight)*(24+9*rest+6*ease(t,3.24,3.78))*(1-ease(t,9.97,10.48));
    const look=24*bump(2.28,2.38,2.81)-21*bump(2.78,2.84,3.04);
    const focus=new T.Quaternion().setFromAxisAngle(horizontal,rad(tip+fluster*24));
    if(look) focus.multiply(q.setFromAxisAngle(v(0,1,0),rad(look)));
    distribute(focus);
    breathe(clock,(1-flight)*(1-peck));
    const yaw=T.MathUtils.radToDeg(new T.Euler().setFromQuaternion(skull.getWorldQuaternion(q),'XYZ').y);
    const approach=1-ease(t,-.45,1.23);
    const hop=ease(t,3.24,3.78);
    const out=Math.max(0,t-10.37);
    root.position.set(.32*approach+.94*out*out,1.57*approach+.32*(1-ease(t,.61,1.23))+
      1.65*out*ease(out,0,.48),-3.23*approach+.551*hop+.74*out*out);
    root.rotation.y=-.18*approach+1.22*ease(t,10.38,11.32);
    root.updateMatrixWorld(true);
    return {flight,lean,peck,yaw,fluster};
  }
  return {root, mesh, profile, peckTime, motion:{bones,set,peckTime}, set,stats:{triangles,fringe},
    dispose(){
      root.removeFromParent();
      const skeletons=new Set();
      root.traverse(n=>{
        if(!n.isMesh) return;
        if(n.skeleton) skeletons.add(n.skeleton);
        n.geometry.dispose();
        n.material.map?.dispose();
        n.material.normalMap?.dispose();
        n.material.dispose();
      });
      for(const s of skeletons) s.dispose();
    },
  };
}
