import * as T from 'three';
import { refine } from './vulture-geometry.mjs';
import { buildEyes } from './vulture-eyes.mjs';
import { buildBearStrands } from './shell-fur.mjs';

// A repeatable swatch painted in millimetres, independent of the flight
// atlas. The red channel stores down strokes, green pores and blue grain.
function detailSwatch() {
  const canvas = document.createElement('canvas');
  const n = canvas.width = canvas.height = 768;
  const ctx = canvas.getContext('2d');
  let seed = 74178;
  const rand = () => ((seed = (Math.imul(1664525,seed)+1013904223) >>> 0) / 4294967296);
  ctx.fillStyle = '#818181';
  ctx.fillRect(0,0,n,n);
  ctx.lineCap = 'round';
  for (let i=0; i<25000; ++i) {
    const x = rand()*n, y = rand()*n;
    const width = 0.48 + 1.98*rand(), length = 7 + 58*rand();
    const sweep = Math.sin(8*Math.PI*x/n + 3*Math.sin(10*Math.PI*y/n));
    const arc = (0.22*sweep + 0.36*(rand()-0.5))*length;
    ctx.strokeStyle = rand()<0.52 ? 'rgba(255,255,255,.56)' : 'rgba(0,0,0,.52)';
    ctx.lineWidth = width;
    for (const u of x+length>n ? [x,x-n] : [x]) {
      for (const v of y<30 ? [y,y+n] : y>n-30 ? [y,y-n] : [y]) {
        ctx.beginPath();
        ctx.moveTo(u,v);
        ctx.quadraticCurveTo(u+0.57*length,v+arc*0.13,u+length,v+arc);
        ctx.stroke();
      }
    }
  }
  const pixels = ctx.getImageData(0,0,n,n);
  const a = pixels.data;
  for (let i=0; i<a.length; i+=4) {
    a[i+1] = rand()*255;
    a[i+2] = rand()*255;
  }
  ctx.putImageData(pixels,0,0);
  const texture = new T.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

const finish = /* glsl */`
  vec3 p = vLocal;
  float flank = abs(p.x);
  vec3 atlas = diffuseColor.rgb;
  float head = vRegion.x;
  float collar = vRegion.z;
  float comb = sqrt(0.00006 + p.x*p.x);
  vec2 base = vec2(p.z + comb*0.36, p.y + 0.67*comb);
  vec2 disc = vec2(p.z-0.522, p.y-0.455);
  float orbit = length(vec2(disc.x*0.96,disc.y*1.2));
  float angle = atan(disc.y,disc.x);
  vec2 grainUV = base*11. + 0.032*sin(base.yx*119.);
  vec3 small = texture2D(tSwatch,grainUV).rgb - 0.5;
  vec3 large = texture2D(tSwatch,base*3.75).rgb - 0.5;
  float bill = smoothstep(0.54,0.558,p.z+0.33*(0.431-p.y));
  float cheek = (1.-smoothstep(0.018,0.045,orbit)) * smoothstep(0.008,0.026,flank);
  float scars = texture2D(tSwatch,vec2(0.5*angle,orbit*30.)).r;
  float wrinkles = (1.-smoothstep(0.014,0.036,orbit)) *
     sin(orbit*2450.+sin(14.*angle)+3.4*large.g+0.65*cos(34.*angle)) * (0.39+scars);
  float crown = smoothstep(0.445,0.49,p.y);
  float fibres = small.r + 0.4*large.r;
  float skin = (1.-bill) * (1.-0.87*cheek);
  float tuft = 1.-smoothstep(0.41,0.50,p.z) + crown;
  float shell = 1.-smoothstep(0.563,0.581,p.z-0.35*(p.y-0.441));
  float stain = smoothstep(0.027,0.085,atlas.r);
  float dust = 0.22*large.g + 0.09*small.b;
  vec3 down = mix(vec3(0.34,0.218,0.128),vec3(0.81,0.704,0.515),min(1.,0.38*tuft+0.30));
  down = mix(down,vec3(0.262,0.176,0.118),cheek);
  down *= (0.65+0.56*stain) * (1.+0.93*skin*fibres + dust + 0.116*wrinkles);
  vec3 flesh = mix(atlas,down,0.38+0.26*skin+0.35*cheek);
  flesh *= 1. - 0.64*(1.-smoothstep(0.012,0.023,orbit));
  float flush = blush * (1.-smoothstep(0.006,0.035,length(disc+vec2(0.018,0.021))));
  flesh *= vec3(1.+0.68*flush,1.-0.20*flush,1.-0.19*flush);
  vec3 horn = mix(atlas*1.08,vec3(0.48,0.235,0.047),0.31*shell*stain);
  horn *= 1. + 0.34*small.r + 0.33*large.r + 0.19*small.b;
  vec2 slit = vec2(p.z-0.5803,p.y-0.4407);
  vec2 pit = vec2(slit.x-0.44*slit.y,slit.y);
  float nostril = length(pit/vec2(0.0023,0.0062)) + small.g*0.055;
  float lip = 1.-smoothstep(0.04,0.43,abs(nostril-1.07));
  horn *= 1. + lip*0.75 + 0.18*large.g;
  horn = mix(horn,vec3(0.019,0.010,0.006),1.-smoothstep(0.64,1.02,nostril));
  diffuseColor.rgb = mix(atlas,mix(flesh,horn,bill),head);
  diffuseColor.rgb += collar*(vec3(0.095,0.087,0.074) + fibres*0.21);
  diffuseColor.rgb *= 1. + 0.18*vRegion.w + 0.08*vRegion.y*small.g;
  if (vRegion.y < -0.5) {
    float d = abs(vMapUv.x-0.5);
    float shaft = 1.-smoothstep(0.,0.024,d);
    float edge = smoothstep(0.40,0.5,d);
    float vane = sin(187.*(vMapUv.y-0.23*d)+small.g*1.7);
    vec3 feather = mix(vec3(0.042,0.030,0.016),vec3(0.070,0.048,0.026),vMapUv.y);
    diffuseColor = vec4(feather * -vRegion.y * (0.92+0.105*vane + 0.30*shaft + 0.27*edge + 0.58*large.r + 0.32*small.b),1.);
  }
  float relief = head*(0.000085*small.g + 0.000108*large.b + 0.000095*wrinkles + 0.00045*lip +
    (skin*0.000158 + 0.000149)*fibres) + (0.00021*collar + 0.00011*vRegion.w)*fibres;
`;

function textureSkin(mesh,swatch,blush) {
  const mat = mesh.material;
  mat.map.anisotropy = 8;
  mat.onBeforeCompile = shader => {
    shader.uniforms.tSwatch = {value:swatch};
    shader.uniforms.blush = blush;
    const vary = 'varying vec3 vLocal; varying vec4 vRegion;\n';
    shader.vertexShader = 'attribute vec4 region;\n' + vary + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n vLocal=position; vRegion=region;');
    shader.fragmentShader = 'uniform float blush; uniform sampler2D tSwatch;\n' + vary + shader.fragmentShader.replace(
      '#include <color_fragment>', '#include <color_fragment>\n' + finish).replace(
      '#include <roughnessmap_fragment>',
      '#include <roughnessmap_fragment>\n roughnessFactor -= head*bill*0.54;').replace(
      '#include <normal_fragment_maps>', `#include <normal_fragment_maps>
      vec3 a = dFdx(-vViewPosition), b = dFdy(-vViewPosition);
      vec3 ax = cross(b,normal), ay = cross(normal,a);
      float area = dot(a,ax);
      vec3 slope = dFdx(relief)*ax + dFdy(relief)*ay;
      normal = normalize(normal - slope * sign(area) / max(abs(area),1e-10));`);
  };
  mat.addEventListener('dispose', () => swatch.dispose());
}

function groom(mesh, light, puff) {
  const {position:p, normal:n, region} = mesh.geometry.attributes;
  const params = new Float32Array(p.count*4), flow = new Float32Array(p.count*3);
  const outer = new Uint8Array(p.count);
  const {smoothstep} = T.MathUtils;
  for (let i=0; i<p.count; ++i) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const distance = Math.hypot(z-0.522,y-0.455);
    const face = region.getX(i) * smoothstep(distance,0.017,0.033) * (1-smoothstep(z,0.509,0.548));
    const ruff = region.getZ(i)*smoothstep(x*n.getX(i)+(y-0.403)*n.getY(i)+0.032*n.getZ(i),0.001,0.053);
    const neck = face*(1-smoothstep(z,0.41,0.486));
    const length = 0.006*face + 0.011*neck + 0.095*Math.sqrt(ruff);
    const mask = face*0.71 + ruff*0.42;
    outer[i] = +(mask>0.01);
    params.set([mask,length,0.16,0.6],4*i);
    flow.set([x*3,-0.21-0.69*ruff,-1],3*i);
  }
  const coat = buildBearStrands(mesh, {
    outerSkin:outer, weldedNormals:n.array, furParamsArr:params, furCombArr:flow,
    hasAuthoredMask:false,
  }, light, {isHeadMesh:true,rootsPerM2:137000,widthScale:0.91,singleTriangle:true,puff});
  mesh.parent.add(coat.mesh);
  return coat;
}

export function dressVulture(mesh,motion,light) {
  const base = refine(mesh);
  const eyes = buildEyes(motion.bones,light);
  const blush = {value:0};
  textureSkin(mesh,detailSwatch(),blush);
  const puff = { value:0 };
  const coat = groom(mesh,light,puff);
  const stats = { mesh:base.triangles, cards:base.cards, eyes:eyes.triangles, strands:coat.stats.strands,
    triangles:base.triangles+eyes.triangles+coat.stats.totalTriangles };
  return { stats, set(t,state) {
    mesh.morphTargetInfluences[0] = state.fold;
    puff.value = state.puff;
    blush.value = state.fluster;
    eyes.set(state);
  } };
}
