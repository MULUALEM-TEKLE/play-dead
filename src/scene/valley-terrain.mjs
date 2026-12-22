/**
 * Snow ground. As in Top Heavy's snowfield, bake drift relief, contact
 * shadows and track impressions once. Keep the granular detail in world
 * space so it stays put on the glide down to the clearing.
 */
import * as THREE from 'three';
import {
  VALLEY_BOUNDS, bankDistance, clamp, generateAnimalTracks, groundHeight,
  makeRng, noise2D, smoothstep,
} from './valley-geo.mjs';
import { makeGroundSampler, buildTrail, TRAIL_SHADE, TRAIL_UNIFORMS } from './valley-trail.mjs';
import { buildShoreIce } from './valley-ice.mjs';

// One centred impression per pad. RG stores the slope of the pressed snow,
// B stores sky occlusion. The pushed rim catches light on the far side.
function bakeTracks(prints) {
  const size = 1536;
  const scale = size / 12;
  const field = new Float32Array(size * size);
  const rng = makeRng(828);
  function press(x,z,rx,rz,yaw,depth) {
    const cx = x * scale, cz = (z + 7) * scale;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const radius = 1.65 * Math.max(rx,rz) * scale;
    for (let j = Math.floor(cz - radius); j <= cz + radius; j++) {
      for (let i = Math.floor(cx - radius); i <= cx + radius; i++) {
        const dx = (i + 0.5 - cx) / scale, dz = (j + 0.5 - cz) / scale;
        const u = (dx*c - dz*s) / rx, v = (dx*s + dz*c) / rz;
        const r = Math.hypot(u * (1 - 0.15*v), v) + 0.085 * noise2D(i*0.42,j*0.42);
        const rim = 0.164 * Math.exp(-(((r - 1.09) / 0.2) ** 2));
        const hollow = 1 - smoothstep(0.42,1.03,r);
        field[j*size + i] += depth * (rim - hollow) * (0.92 + 0.13*rng());
      }
    }
  }
  for (const pr of prints) {
    const { x,z,yaw,width,length,depth } = pr;
    const bear = pr.kind === 'bear';
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const sink = depth * (0.53 + rng() * 0.38);
    // A heel scuff and a shallow depression under the whole paw connect
    // the individual toe marks. Fore and hind paws disturb different depths.
    press(x-s*length*0.08,z-c*length*0.08,width*0.495,length*0.34,yaw,sink*0.86);
    press(x,z,width*0.61,length*0.58,yaw,sink*0.25);
    if (bear) {
      const skid = 0.26 + rng()*0.28;
      press(x-s*length*skid,z-c*length*skid,width*0.36,length*0.29,yaw,sink*0.12);
    }
    const toes = bear ? 5 : 4;
    for (let i = 0; i < toes; i++) {
      const t = i - (toes-1)*0.5;
      const u = t * width * (bear ? 0.224 : 0.26);
      const v = length * (0.395 - 0.034*t*t + rng()*0.05);
      press(x + c*u + s*v,z - s*u + c*v, width*0.127, length*0.138, yaw + t*0.1,sink*(0.41+0.18*rng()));
    }
  }
  const data = new Uint8Array(size*size*4);
  for (let i = 0; i < field.length; i++) {
    const x = (field[i-1] - field[i+1]) * scale * 0.5 || 0;
    const z = (field[i-size] - field[i+size]) * scale * 0.5 || 0;
    data[i*4] = 128 + Math.round(clamp(x,-1.8,1.8)*70);
    data[i*4+1] = 128 + Math.round(clamp(z,-1.8,1.8)*70);
    data[i*4+2] = Math.round(clamp(-field[i]*22,0,1)*255);
    data[i*4+3] = 255;
  }
  const tex = new THREE.DataTexture(data,size,size);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

function coordinates(lo,hi,near,far,riverMin,riverMax) {
  const axis = [];
  for (let v = lo; v < hi;) {
    axis.push(v);
    v += v >= near && v <= far ? 0.107 : v >= riverMin && v <= riverMax ? 0.32 : 2.6;
  }
  axis.push(hi);
  return axis;
}

function relief(rocks, forest) {
  const xs = coordinates(-VALLEY_BOUNDS.xHalf,VALLEY_BOUNDS.xHalf,1,11,-22,26);
  const zs = coordinates(VALLEY_BOUNDS.zMin,VALLEY_BOUNDS.zMax,-9,8,-40,31);
  const nx = xs.length;
  const nz = zs.length;
  const positions = new Float32Array(nx*nz*3);
  const shade = new Float32Array(nx*nz*3);
  const indices = [];
  const trunks = [...forest.heroA,...forest.heroB,...forest.mid];
  for (let j = 0; j < nz; j++) {
    const z = zs[j];
    const trees = trunks.filter(t => Math.abs(z-t.z) < t.scale*4);
    const stones = rocks.filter(r => Math.abs(z-r.z) < r.rz*2.6);
    for (let i = 0; i < nx; i++) {
      const x = xs[i];
      const edge = bankDistance(x,z);
      let y = groundHeight(x,z);
      const p = j*nx + i;
      let ao = 1;
      if (edge > -0.45) {
        for (const t of trees) {
          const d = ((x-t.x)**2 + (z-t.z)**2) / t.scale**2;
          if (d > 16) continue;
          const root = d * (1 + 0.25 * noise2D(2.7*x,2.7*z));
          y += t.scale * (0.131 * Math.exp(-root*0.94) - 0.42 * Math.exp(-root*3.7));
          ao *= 1 - 0.54 * Math.exp(-d*0.22) - 0.45 * Math.exp(-root*2.5);
        }
        for (const r of stones) {
          const dx = x-r.x, dz = z-r.z;
          if (Math.abs(dx) > r.rx*2.6) continue;
          const c = Math.cos(r.rotY), s = Math.sin(r.rotY);
          const d = Math.hypot((dx*c + dz*s)/r.rx, (dz*c - dx*s)/r.rz);
          const influence = smoothstep(-0.12,0.35, r.y + r.ry - y);
          ao *= 1 - 0.84 * influence * (1 - smoothstep(0.70,1.48,d));
          y += 0.118 * Math.exp(-((d - 1.1)**2)*6) * influence * smoothstep(0,0.5,edge);
        }
      }
      positions[p*3] = x;
      positions[p*3+1] = y;
      positions[p*3+2] = z;
      const n = noise2D(x*0.66,z*0.66) + 0.36 * noise2D(x*2.03,z*1.78);
      shade[p*3] = edge + 0.21*n;
      shade[p*3+1] = ao;
      shade[p*3+2] = noise2D(x*0.38 - 9.2,z*0.38 + 6.4);
      if (i && j) indices.push(p-nx-1,p-1,p-nx,p-1,p,p-nx);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions,3));
  geo.setAttribute('aShade', new THREE.BufferAttribute(shade,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return { geo, heightAt: makeGroundSampler(xs,zs,positions) };
}

// Filter the forest shadow once, in the snow surface's own coordinates.
// A blocker several metres up casts a softer penumbra than a nearby pebble.
function groundShadow(geo) {
  const target = new THREE.WebGLRenderTarget(1536,2048,{
    format: THREE.RedFormat, depthBuffer: false,
    minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true,
  });
  const projection = new THREE.Vector4(1/48,1/64,0.5,0.55);
  function bake(renderer, shadow) {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uProjection: { value: projection }, uShadow: { value: shadow.matrix },
        uMap: { value: shadow.map.texture },
      },
      side: THREE.DoubleSide,
      vertexShader: `
        uniform vec4 uProjection;
        uniform mat4 uShadow;
        varying vec3 vSc;
        void main() {
          vec2 uv = position.xz * uProjection.xy + uProjection.zw;
          vSc = (uShadow * vec4(position + normal * 0.008,1.)).xyz;
          gl_Position = vec4(uv*2.-1.,0.,1.);
        }
      `,
      fragmentShader: `
        #include <packing>
        varying vec3 vSc;
        uniform sampler2D uMap;
        float readShadow(vec2 offset){
          return unpackRGBAToDepth(texture2D(uMap,vSc.xy + offset));
        }
        void main(){
          float angle = 6.283 * fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
          vec2 axis = vec2(cos(angle),sin(angle));
          mat2 spin = mat2(-0.737,0.676,-0.676,-0.737);
          float blocker = 0.;
          for(int i=0;i<8;i++) {
            float z = readShadow(axis * 0.00043 * sqrt(float(i)));
            blocker = max(blocker,vSc.z-z);
            axis = spin * axis;
          }
          float radius = clamp(blocker*0.033,0.00027,0.00225);
          float lit = 0.;
          for (int i=0; i<52; i++){
            float z = readShadow(axis * radius * sqrt((float(i)+0.5)/52.));
            lit += smoothstep(vSc.z-0.00015,vSc.z-0.00007,z);
            axis = spin * axis;
          }
          gl_FragColor = vec4(lit/52.,0.,0.,1.);
        }
      `,
    });
    const previous = renderer.getRenderTarget();
    const mesh = new THREE.Mesh(geo,mat);
    mesh.frustumCulled = false;
    renderer.setRenderTarget(target);
    renderer.render(mesh,new THREE.OrthographicCamera(-1,1,1,-1,0,1));
    renderer.setRenderTarget(previous);
    mat.dispose();
  }
  return { target, projection, bake };
}

function snowMaterial(sunDir, textures, tracks, shadow, trail) {
  const mat = new THREE.MeshLambertMaterial();
  mat.customProgramCacheKey = () => trail ? 'trail' : 'bank';
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, trail?.uniforms, {
      uSun: { value: shadow.target.texture }, uProjection: { value: shadow.projection },
      uSunDir: { value: sunDir }, uTracks: { value: tracks },
      uPebbles: { value: textures.pebbles }, uPebblesN: { value: textures.pebblesN },
      uGravel: { value: textures.gravel }, uRelief: { value: textures.relief },
    });
    const varyings = 'varying vec3 vGround, vN, vShade;\n';
    shader.vertexShader = varyings + 'attribute vec3 aShade;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vN = normal;
      vGround = position;
      vShade = aShade;
    `);
    shader.fragmentShader = varyings + `
      ${trail ? TRAIL_UNIFORMS : ''}
      uniform vec3 uSunDir;
      uniform vec4 uProjection;
      uniform sampler2D uSun;
      uniform sampler2D uPebbles, uPebblesN, uGravel, uTracks, uRelief;
      float grain(vec2 p){
        vec3 p3 = fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));
        p3 += dot(p3,p3.yzx+33.33);
        return fract((p3.x+p3.y)*p3.z);
      }
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec2 xz = vGround.xz;
      vec3 V = normalize(cameraPosition ${trail ? '+ uOrigin' : ''} - vGround);
      vec2 shadeUv = xz * uProjection.xy + uProjection.zw;
      float fade = smoothstep(0.43,0.5,max(abs(shadeUv.x-0.5),abs(shadeUv.y-0.5)));
      float sun = mix(texture2D(uSun,shadeUv).r,0.48,fade);
      float wet = 1. - smoothstep(0.03,0.26,vGround.y);
      float pixel = max(length(dFdx(xz)),length(dFdy(xz)));
      float close = 1. - smoothstep(0.009,0.067,pixel);
      vec3 N = normalize(vN);
      vec3 grit = texture2D(uGravel,xz*0.84).rgb;
      float cover = smoothstep(-0.11,0.12,vShade.x + (grit.g-0.24)*0.52)
        * smoothstep(-0.055,0.073,vGround.y) * smoothstep(0.22,0.54,N.y);
      vec3 stone = vec3(0.);
      if(cover < 0.999) {
        vec2 uv = xz * 0.51;
        vec3 pebbles = texture2D(uPebbles,uv).rgb;
        vec2 b = texture2D(uPebblesN,uv).xy * 2. - 1.;
        vec3 n = normalize(N + vec3(b.x,0.,b.y) * 0.69);
        stone = mix(pebbles,grit,0.22) * (0.58 - wet*0.34)
          * (vec3(0.22,0.34,0.49) + vec3(1.4,0.83,0.37)*max(dot(n,uSunDir),0.)*sun);
      }
      vec3 powder = vec3(0.);
      if(cover > 0.) {
        vec3 track = texture2D(uTracks, (xz + vec2(0.,7.))/12.).rgb;
        ${trail ? TRAIL_SHADE : 'float contact = 1.;'}
        vec2 slope = (track.rg - 128./255.) * 4.6;
        vec2 gust = mat2(0.84,-0.54,0.54,0.84)*xz;
        vec2 relief = texture2D(uPebblesN,gust * vec2(0.11,0.047)).xy - 0.5;
        float fleck = grain(floor(xz*235.));
        vec2 drift = texture2D(uPebblesN,gust * vec2(0.19,0.049)+0.42).xy - 0.5;
        // Photographed crust: pits, crumbs and buried twigs at two scales.
        vec3 crust = texture2D(uRelief,gust*0.43).rgb;
        vec3 crumb = texture2D(uRelief,mat2(0.31,0.95,-0.95,0.31)*xz*1.9).rgb;
        N = normalize(N + vec3(crust.r-.5,0.,.5-crust.g)*1.15 + vec3(crumb.r-.5,0.,.5-crumb.g)*0.85*close
          + vec3(slope.x,0.,slope.y) + close*(0.26*vec3(relief.x,0.,relief.y)
          + 0.17*vec3(drift.x,0.,drift.y)));
        float sky = smoothstep(0.28,1.,N.y);
        float hollow = clamp(0.29 - 0.31*vShade.z + (1.-sky)*0.53 + 0.79*track.b,0.,1.);
        float ao = contact * vShade.y * (1. - 0.46 * track.b);
        vec3 indirect = mix(vec3(0.255,0.385,0.585),vec3(0.085,0.155,0.29),hollow);
        indirect *= clamp(0.93 + 0.52*N.x - 0.52*N.z,0.47,1.26);
        vec3 direct = vec3(3.18,1.82,0.74) * sun * max(dot(N,uSunDir),0.) * (1. - 0.76*track.b);
        float luster = pow(max(0.,dot(reflect(-V,N),uSunDir)),15.) * sun;
        float micro = (fleck - 0.5) * (1.-smoothstep(0.003,0.009,pixel));
        float dust = 0.86 + 0.30*crust.b + 0.63*close*(grit.g-0.21) + 0.207*micro;
        powder = (indirect + direct + vec3(0.69,0.43,0.20)*luster) * ao * dust;
        // Rare facets with a narrow glint. Mip out before they alias.
        float facets = grain(floor(xz*270.));
        float glitter = smoothstep(0.9965,1.,facets) * smoothstep(0.25,0.93,fleck)
                      * (1.-smoothstep(0.005,0.012,pixel));
        powder += mix(vec3(0.38,0.60,0.96),vec3(2.6,1.8,0.82),sun)
          * glitter * (0.55 + 1.4*(1.-max(0.,dot(V,N)))) * ao;
      }
      outgoingLight = mix(stone,powder,cover);
      #include <opaque_fragment>
    `);
  };
  return mat;
}

export function buildValleyTerrain(scene, sunDir, textures, rocks, forest) {
  const group = new THREE.Group();
  group.name = 'ValleyTerrainRoot';
  const prints = generateAnimalTracks();
  const tracks = bakeTracks(prints);
  const { geo, heightAt } = relief(rocks,forest);
  const trail = buildTrail(heightAt);
  const shadow = groundShadow(geo);
  const terrainMesh = new THREE.Mesh(geo, snowMaterial(sunDir,textures,tracks,shadow));
  terrainMesh.name = 'ValleySnowTerrain';
  terrainMesh.receiveShadow = true;
  const ice = buildShoreIce(textures);
  group.add(terrainMesh,ice);
  scene.add(group);
  return {
    trailMaterial: () => snowMaterial(sunDir,textures,tracks,shadow,trail),
    group, terrainMesh, trail, shoreIceGroup: ice, trackCount: prints.length, bake: shadow.bake,
    dispose() {
      group.removeFromParent();
      terrainMesh.geometry.dispose();
      terrainMesh.material.dispose();
      tracks.dispose();
      trail.dispose();
      shadow.target.dispose();
      ice.geometry.dispose();
      ice.material.dispose();
    },
  };
}
