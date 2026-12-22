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

const PLUMES = /* glsl */ `
  float plumeHash(vec3 p) { return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453); }
  float plumeNoise(vec3 p) {
    vec3 i=floor(p), f=fract(p);
    f=f*f*(3.-2.*f);
    vec4 a=vec4(plumeHash(i),plumeHash(i+vec3(1,0,0)),plumeHash(i+vec3(0,1,0)),plumeHash(i+vec3(1,1,0)));
    i.z+=1.;
    vec4 b=vec4(plumeHash(i),plumeHash(i+vec3(1,0,0)),plumeHash(i+vec3(0,1,0)),plumeHash(i+vec3(1,1,0)));
    a=mix(a,b,f.z);
    return mix(mix(a.x,a.y,f.x),mix(a.z,a.w,f.x),f.y);
  }
  // Pointed feathers in staggered rows: x is the light left by the overlap
  // of the feather above, y the fine barbs.
  vec2 plume(vec2 q) {
    float light=1., barbs=0., best=-1.;
    for (int k=-2;k<=0;k++) {
      float row=floor(q.y)+float(k);
      float x=q.x+.5*mod(row,2.)+.31*(plumeHash(vec3(row,3.,1.))-.5);
      float col=floor(x);
      float r=plumeHash(vec3(col,row,5.));
      float a=x-col-.5+.16*(r-.5);
      float b=(q.y-row)/(2.05+.7*r);
      float tip=1.-b-2.1*a*a-.25*abs(a);
      if (tip>0. && row>best-9e3) {
        light=smoothstep(0.,.10,tip)*.22+.78*smoothstep(-.05,.62,b+.22*r)*(.86+.22*r);
        barbs=sin(70.*a*(1.-.35*b)+26.*b*sign(a)+6.*r)*(.4+.6*b);
        break;
      }
    }
    return vec2(light,barbs);
  }
`;

// The modelled bill is deep and the neck is a tube. Reduce the bill and
// spread the hackles over the shoulders. Painted zones keep the old point.
function refine(geometry) {
  const p=geometry.attributes.position;
  geometry.setAttribute('aBind',p.clone());
  for(let i=0;i<p.count;i++) {
    let x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    const bill=ease(z,.268,.312)*ease(y,.725,.75);
    const ruff=(ease(y,.555,.625)-ease(y,.675,.775))*(1-ease(Math.abs(x),.12,.17));
    // The lower edge runs down into the hook in one curve, without a step.
    y-=.013*ease(z,.343,.378)**2*(1-ease(z,.381,.392))*ease(y,.746,.771)*(1-ease(y,.784,.800));
    x*=(1-.10*bill)*(1+.34*ruff);
    z=z+(.275-z)*.17*bill+(z-.17)*.16*ruff;
    y=y+(.822-y)*.15*bill;
    p.setXYZ(i,x,y,z);
  }
}

function dress(node,light,flush) {
  const mat = node.material;
  node.frustumCulled=false;
  node.castShadow=node.receiveShadow=!mat.transparent;
  if (mat.map) mat.map.anisotropy=8;
  if (mat.name==='Pupil') {
    // The optical highlight belongs to the cornea alone.
    mat.roughness=1;
    mat.envMapIntensity=0;
  }
  if (mat.name==='Iris') {
    mat.emissiveMap=mat.map;
    mat.emissive.setScalar(.05);
    // The brow and the upper lid shade the top of the eye. The rim is dark.
    mat.onBeforeCompile=shader=>{
      shader.vertexShader='varying vec3 irisPoint;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>','#include <begin_vertex>\n irisPoint=position;');
      shader.fragmentShader='varying vec3 irisPoint;\n'+shader.fragmentShader.replace(
        '#include <opaque_fragment>',`
        vec2 q=irisPoint.yz-vec2(.836,.261);
        outgoingLight*=vec3(1.,.90,.66)*mix(.30,1.,smoothstep(.0085,-.002,q.x))*mix(1.,.42,smoothstep(.0074,.0098,length(q)));
        #include <opaque_fragment>`);
    };
  }
  if (mat.name==='OrbitalSkin') {
    mat.onBeforeCompile=shader=>{
      shader.vertexShader='varying vec3 lidPoint;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>','#include <begin_vertex>\n lidPoint=position;');
      shader.fragmentShader='varying vec3 lidPoint;\n'+shader.fragmentShader.replace(
        '#include <color_fragment>',`#include <color_fragment>
        float pores=fract(52.982*fract(dot(floor(lidPoint*4200.),vec3(.069,.0058,.072))));
        diffuseColor.rgb *= .72+.46*pores+.11*sin(2550.*lidPoint.z+sin(lidPoint.y*600.));`);
    };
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
        // One reflection of the bright sky opening. Fall off at the
        // limbus so an oblique glimpse never exposes a blue sidewall.
        float wet = smoothstep(.27,.83,dot(viewRay,normal));
        float spark = pow(max(dot(reflect(-viewRay,normal),normalize(vec3(-.32,.29,.91))),0.),255.) * wet;
        outgoingLight = glass*(.17+.48*sky)+vec3(4.9,4.6,4.2)*spark;
        diffuseColor.a = .018+wet*(.021+.141*sky)+.95*spark;
        #include <opaque_fragment>`);
    };
  }
  if (mat.name==='Vanes') {
    mat.alphaToCoverage=true;
    // Quills poke through the head as white chips. Keep the ruff's own fringe.
    mat.onBeforeCompile=shader=>{
      shader.vertexShader='attribute vec3 aBind; varying vec3 bindPoint;\n'+shader.vertexShader.replace(
        '#include <begin_vertex>','#include <begin_vertex>\n bindPoint=aBind;');
      shader.fragmentShader='varying vec3 bindPoint;\n'+shader.fragmentShader.replace(
        '#include <color_fragment>',`#include <color_fragment>
        if (bindPoint.y>.655) discard;
        diffuseColor.rgb*=mix(1.,.74,smoothstep(.52,.60,bindPoint.y));`);
    };
  }
  if (mat.name!=='Mantle' && mat.name!=='Scutes') return;
  const skin=mat.name==='Mantle';
  mat.customProgramCacheKey=()=>mat.name;
  mat.onBeforeCompile=shader=>{
    shader.uniforms.flush=flush;
    shader.vertexShader='attribute vec3 aBind; varying vec3 bindPoint;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>','#include <begin_vertex>\n bindPoint=aBind;');
    shader.fragmentShader=PLUMES+'varying vec3 bindPoint; uniform float flush;\n'+shader.fragmentShader.replace(
      '#include <color_fragment>',`#include <color_fragment>
      vec3 p=bindPoint;
      float grain=fract(52.982*fract(dot(floor(p*3100.),vec3(.069,.0058,.072))))-.5;
      ${skin ? `
      float cheek = 1.-smoothstep(.006,.048,length((p.yz-vec2(.801,.226))*vec2(1.16,.94)));
      // The fine white feathers beneath the hinge cross several UV seams.
      // Soften the baked scales here and comb short barbs down the cheek.
      float jaw=smoothstep(.248,.278,p.z)*(1.-smoothstep(.292,.315,p.z))
        *smoothstep(.752,.773,p.y)*(1.-smoothstep(.780,.793,p.y));
      float comb=abs(p.x)*1900.+p.y*620.+1.2*sin(322.*p.z+111.*abs(p.x));
      vec3 barb=vec3(.819,.79,.725)*(.95+.044*sin(comb)+.042*grain);
      diffuseColor.rgb=mix(diffuseColor.rgb,barb,.90*jaw);
      // The painted keratin, cere and commissure islands are warmer
      // than the adjacent ivory. Follow those borders through jaw motion.
      float gold = smoothstep(.12,.46,diffuseColor.r-diffuseColor.b);
      float bill = gold*smoothstep(.253,.269,p.z)*smoothstep(.724,.748,p.y);
      float ridge = smoothstep(.335,.37,p.z)*(1.-smoothstep(.002,.014,abs(p.x-.001)));
      float cere = (1.-smoothstep(.346,.357,p.z-.49*(p.y-.829)))*smoothstep(.802,.819,p.y);
      float wear = sin(1900.*p.y+520.*p.z+1.8*sin(390.*p.z))*sin(283.*p.x+260.*p.z);
      // Soften the reprojected UV borders in the deep part of the naris.
      float u=(p.z-.3365)/.0089;
      float v=(p.y-.826-.0044*u+.00065*u*u)/.0033;
      float opening=length(vec2(u,v/clamp(1.+.21*u,.7,1.3)));
      float pit=1.-smoothstep(.71,1.04,opening);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.023,.005,.002)*(1.+.4*grain),pit);
      float white = smoothstep(.69,.75,p.y)*(1.-bill)*(1.-smoothstep(.225,.26,p.z));
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.77,.74,.69),white*(1.-smoothstep(.025,.19,diffuseColor.r)));
      // Warm reflected light in the white throat below the shaded bill.
      float throat = smoothstep(.54,.605,p.y)*(1.-smoothstep(.72,.80,p.y));
      float ivory = throat * smoothstep(.19,.62,diffuseColor.r) * (1.-bill);
      diffuseColor.rgb *= mix(vec3(1.),vec3(1.37,1.08,.82),ivory);
      diffuseColor.rgb *= 1.+.05*grain*(1.-bill);
      diffuseColor.rgb *= mix(vec3(1.),vec3(1.08,.32,.28),cheek*flush);
      // Keratin: growth lines along the hook, chalky wear and fine scratches.
      float horn=.5, scratch=0.;
      if (bill>.002) {
        horn=plumeNoise(p*vec3(300.,420.,170.));
        scratch=smoothstep(.74,.97,plumeNoise(p*vec3(900.,2300.,330.)+7.));
      }
      // A waxy yellow cere runs into an amber hook with a pale, worn tip.
      float billLum=clamp(dot(diffuseColor.rgb,vec3(.5,.45,.05))*2.1,.55,1.25);
      vec3 keratin=mix(vec3(.86,.43,.012),vec3(.74,.30,.014),smoothstep(.335,.372,p.z+.05*(horn-.5)));
      keratin=mix(keratin,vec3(.52,.33,.12),smoothstep(.800,.745,p.y+.012*(horn-.5))*smoothstep(.352,.376,p.z)*.55);
      keratin=mix(keratin,vec3(.74,.62,.40),.30*scratch*smoothstep(.34,.37,p.z));
      keratin*=mix(1.,billLum,.45)*(.94+.12*horn);
      diffuseColor.rgb = mix(diffuseColor.rgb,keratin*(.84+.3*smoothstep(.76,.84,p.y)),bill);
      // Lanceolate head feathers overlap backwards and down. Each one shades
      // the base of the next. Barbs run along the shaft.
      float plumed = smoothstep(.60,.66,p.y)*(1.-bill)*smoothstep(.25,.5,diffuseColor.r);
      float orbit = smoothstep(.016,.030,length((p.yz-vec2(.836,.261))));
      float nape = smoothstep(.80,.73,p.y);
      vec2 skull = vec2(atan(p.x,p.y-.792)*(p.x>0.?1.:1.)*9.5, -p.z*78.);
      vec2 hackle = vec2(atan(p.x,p.z-.19)*8.5, -p.y*37.);
      vec2 lay = vec2(1.,0.);
      if (plumed>.002) lay = mix(plume(skull*vec2(1.25,1.1)),plume(hackle),nape);
      // The bony brow hides the top of the eye and shades the lores.
      vec2 e=p.yz-vec2(.836,.258);
      float over=e.x-.0165-.20*e.y;
      float brow=smoothstep(.0085,-.001,over)*smoothstep(-.012,-.002,over)*smoothstep(.040,.010,abs(e.y));
      float lore=smoothstep(.046,.016,length(e*vec2(1.25,.8)))*(1.-bill);
      diffuseColor.rgb*=(1.-.50*brow)*(1.-.36*lore);
      diffuseColor.rgb *= mix(vec3(1.),mix(vec3(.50,.485,.47),vec3(1.04),lay.x)*(1.+.06*lay.y),plumed*orbit*.92);
      // Above the gape the soft cere carries a broken, warm highlight.
      float lip=smoothstep(.91,1.22,opening)*(1.-smoothstep(1.22,1.58,opening));
      diffuseColor.rgb *= 1.+.16*lip+.055*bill*wear;
      float hinge=1.-smoothstep(.001,.006,abs(p.z-.352-.49*(p.y-.829)));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.97,.445,.018),.31*hinge*cere*bill*(1.-pit));
      ` : `
      float scale = sin(p.y*1090.+p.z*65.+3.4*sin(160.*p.x));
      diffuseColor.rgb *= .89+.08*scale+.19*grain;
      `}`);
    if (skin) shader.fragmentShader=shader.fragmentShader
      .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor,.27+.10*cere+.06*horn+.12*scratch,bill);`)
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        // Smooth horn. The cere ends in a raised lip and the naris is a real pit.
        {
          float rise=.0009*(1.-smoothstep(.3465,.3515,p.z-.49*(p.y-.829)))*smoothstep(.792,.806,p.y)-.0026*pit+.00012*horn;
          vec3 at=-vViewPosition, sx=dFdx(at), sy=dFdy(at), N=normalize(vNormal)*faceDirection;
          vec3 r1=cross(sy,N), r2=cross(N,sx);
          float det=dot(sx,r1);
          vec3 slope=sign(det)*(dFdx(rise)*r1+dFdy(rise)*r2);
          normal=normalize(mix(normal,normalize(abs(det)*N-slope),bill));
        }`)
      .replace('#include <opaque_fragment>',`
        float wrap = pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),3.);
        outgoingLight += vec3(.070,.036,.007)*bill*(.10+.22*cere+wrap)*(.91+.18*wear);
        // The low sun is behind the bird. Snow light falls off under the brow,
        // the bill and the breast.
        vec3 up = inverseTransformDirection(normal,viewMatrix);
        // The glossy hook mirrors the open sky above a dark band of trees.
        vec3 mirror = reflect(-normalize(vViewPosition),normal);
        mirror = inverseTransformDirection(mirror,viewMatrix);
        outgoingLight += bill*(1.-.45*cere)*(1.-pit)*(.050+.55*wrap)*vec3(.74,.82,1.)*smoothstep(.05,.55,mirror.y);
        // White plumage is warm. The snow and sky tint it only in part.
        outgoingLight *= mix(vec3(1.),vec3(1.10,1.02,.90),plumed);
        outgoingLight *= mix(mix(.50,.36,bill),1.,smoothstep(-.75,.65,up.y+.35*up.x));
        #include <opaque_fragment>`);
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
    const contour=Math.max(.45,ease(Math.abs(x),.041,.103));
    const mask=ease(y,.59,.65)*orbit*cere*(.13+.87*contour);
    const ruff=1-ease(y,.688,.821);
    const length=.0042+.0062*ruff*(.3+.7*contour)+.0034*(1-ease(z,.13,.24));
    outerSkin[i]=Number(mask>.01);
    furParamsArr.set([.73*mask,length,.1,.48],i*4);
    furCombArr.set([(2.5-1.5*ruff)*x,-.23-1.6*ruff,-1+.88*ruff],i*3);
  }
  const coat=buildBearStrands(mesh,{outerSkin,weldedNormals:n.array,furParamsArr,furCombArr,
    hasAuthoredMask:false},light,{isHeadMesh:true,rootsPerM2:176000,widthScale:.72,singleTriangle:true,puff});
  // Down is white to the base. Keep the longer backlit filaments at
  // the contour while letting the painted vanes carry the interior.
  const material=coat.mesh.material;
  material.vertexShader=material.vertexShader
    .replace('mix(0.10,1.14,pow(t,0.8))', 'mix(.66,1.02,t)')
    .replace('vec3 pigment = textureLod(uCoat, aUV.xy, 0.65).rgb;',
      'vec3 pigment = max(vec3(.56,.55,.53),textureLod(uCoat, aUV.xy, .65).rgb);')
    .replace('float scatter = edge', 'float scatter = t * edge');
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
    refine(node.geometry);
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
    const blinkAge=visit.blinkAge??(t-(t<4?2.42:t<8?5.04:9.22));
    if(blinkAge>=0 && blinkAge<.32) sample(clips.blink,blinkAge,1,/^(Upper|Lower)Lid_/);
    if(visit.membrane>0) sample(clips.third,.13,visit.membrane,/^ThirdLid_/);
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
    // Sink the head between the shoulders, as a perched eagle does.
    const sink=1-.30*(1-flight)*(1-peck);
    for(const n of neck.slice(1)) n.position.multiplyScalar(sink);
    const focus=new T.Quaternion().setFromAxisAngle(horizontal,rad(tip+fluster*24));
    // Stand three-quarters to the player, as a wary bird does. The head keeps
    // its aim. Turn on the wing, and square up while the head fills the lens.
    const turn=rad(38)*ease(t,-.35,.72)*(1-ease(t,10.42,11.06))*(1-.8*lean)*(1-peck);
    if(look) focus.multiply(q.setFromAxisAngle(v(0,1,0),rad(look)));
    focus.premultiply(q.setFromAxisAngle(v(0,1,0),-turn));
    distribute(focus);
    breathe(clock,(1-flight)*(1-peck));
    const yaw=T.MathUtils.radToDeg(new T.Euler().setFromQuaternion(skull.getWorldQuaternion(q),'XYZ').y);
    const approach=1-ease(t,-.45,1.23);
    const hop=ease(t,3.24,3.78);
    const out=Math.max(0,t-10.37);
    root.position.set(.32*approach+.94*out*out,1.57*approach+.32*(1-ease(t,.61,1.23))+
      1.65*out*ease(out,0,.48),-3.23*approach+.551*hop+.74*out*out);
    root.rotation.y=turn-.18*approach+1.22*ease(t,10.38,11.32);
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
