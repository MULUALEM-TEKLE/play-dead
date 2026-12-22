import * as T from 'three';
import { CLEARING_POS, noise2D } from './valley-geo.mjs';

// Height above the actual two triangles of each snow cell, including
// wind drifts and the banks of displaced snow at stones and tree roots.
export function makeGroundSampler(xs, zs, positions) {
  function cell(grid, n) {
    let a = 0, b = grid.length - 1;
    while (b - a > 1) {
      const i = (a+b) >> 1;
      if (grid[i] <= n) a = i;
      else b = i;
    }
    return a;
  }
  return (x,z) => {
    const i = cell(xs,x), j = cell(zs,z);
    const u = (x-xs[i]) / (xs[i+1]-xs[i]);
    const v = (z-zs[j]) / (zs[j+1]-zs[j]);
    const k = 3*(j*xs.length+i)+1, row = 3*xs.length;
    return u+v < 1
      ? (1-u-v)*positions[k] + u*positions[k+3] + v*positions[k+row]
      : (u+v-1)*positions[k+row+3] + (1-u)*positions[k+row] + (1-v)*positions[k+3];
  };
}

// A narrow signed height field beside the river. Update it only at
// touchdown. Dark is compressed powder, light the snow pushed up around it.
export function buildTrail(heightAt) {
  const origin = new T.Vector3(CLEARING_POS.x, heightAt(CLEARING_POS.x, CLEARING_POS.z), CLEARING_POS.z);
  const width = 512, height = 2048, scale = 160;
  const pixels = new Uint8Array(width*height).fill(128);
  const map = new T.DataTexture(pixels, width, height, T.RedFormat);
  map.needsUpdate = true;
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  const paws = Array.from({length:4}, () => new T.Vector3(0,5,0));
  const uniforms = {
    uTrail: { value: map }, uOrigin: { value: origin }, uPaws: { value: paws },
    uBird: { value: false },
  };
  const heightHere = (x,z) => heightAt(x + origin.x, z + origin.z) - origin.y;
  let count = 0;
  function stamp(x,z,yaw,bird = false) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    function press(a,b,rx,rz,r,depth) {
      const cx = width/2 + scale*(x+a*c+b*s), cz = scale*(11+z-a*s+b*c);
      const cs = Math.cos(yaw+r), sn = Math.sin(yaw+r);
      const radius = Math.ceil(1.55 * Math.max(rx,rz) * scale);
      for (let j = Math.floor(cz)-radius; j <= cz+radius; j++) {
        for (let i = Math.floor(cx)-radius; i <= cx+radius; i++) {
          if (j<1 || i<1 || j>=height-1 || i>=width-1) continue;
          const dx = (i+0.5-cx)/scale, dz = (j+0.5-cz)/scale;
          const d = Math.hypot((dx*cs-dz*sn)/rx,(dx*sn+dz*cs)/rz) + 0.13*noise2D(i*0.44,j*0.44);
          if (d > 1.5) continue;
          // Powder pushed up in a rim around the print.
          const edge = 0.55 * Math.exp(-(((d-1.12)/0.21)**2));
          const v = Math.round(128+depth*(edge-1+T.MathUtils.smoothstep(d,0.44,1)));
          const k = j*width+i;
          pixels[k] = v < 128 ? Math.min(v,pixels[k]) : pixels[k]<128 ? pixels[k] : Math.max(v,pixels[k]);
        }
      }
    }
    if (bird) {
      press(0,0,0.023,0.028,0,100);
      // From the pad to each hook, with a longer central digit and
      // a shorter, deep impression where the rear talon takes weight.
      for (const [angle,length] of [[-.54,.108],[0,.138],[.54,.108],[Math.PI,.099]]) {
        press(length*.5*Math.sin(angle),length*.5*Math.cos(angle),.013,length*.57,angle,109);
      }
    } else {
      press(0,0,0.083,0.087,0,118);
      for (let j=-2;j<=2;j++) press(j*0.035,0.105-j*j*0.007,0.018,0.028,j*0.14,98);
    }
    count++;
    map.needsUpdate = true;
  }

  return {
    heightHere, origin, uniforms, paws, stamp,
    get count() { return count; },
    reset() {
      if (count) {
        count = 0;
        pixels.fill(128);
        map.needsUpdate = true;
      }
      for (const p of paws) p.y = 5;
    },
    dispose() { map.dispose(); },
  };
}

export const TRAIL_UNIFORMS = /* glsl */ `
  uniform vec3 uOrigin, uPaws[4];
  uniform sampler2D uTrail;
  uniform bool uBird;
`;

export const TRAIL_SHADE = /* glsl */ `
  float contact = 1.;
  {
    vec3 p = vGround-uOrigin;
    float lit = 1.;
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
      DirectionalLightShadow caster = directionalLightShadows[0];
      lit = getShadow(directionalShadowMap[0],caster.shadowMapSize,caster.shadowIntensity,
        caster.shadowBias,caster.shadowRadius,vDirectionalShadowCoord[0]);
    #endif
    sun *= lit;
    contact *= 0.80+0.20*lit;
    for(int i=0;i<4;i++){
      vec2 dist = (p.xz-uPaws[i].xz)*(uBird ? vec2(20.,15.) : vec2(7.7,6.1));
      float lift = smoothstep(0.01,0.12,uPaws[i].y);
      contact *= 1.-0.81*(1.-lift)*exp(-dot(dist,dist));
      // Powder pushed up in a lit ring around a planted paw.
      float ring = (length(dist)-1.25)/0.3;
      contact *= 1.+0.3*(1.-lift)*exp(-ring*ring);
    }
    vec2 d = vec2(1./512.,1./2048.);
    vec2 uv = (p.xz+vec2(1.6,11.))*160.*d;
    float pressed = texture2D(uTrail,uv).r;
    vec2 slope = vec2(
      texture2D(uTrail,uv-vec2(d.x,0.)).r-texture2D(uTrail,uv+vec2(d.x,0.)).r,
      texture2D(uTrail,uv-vec2(0.,d.y)).r-texture2D(uTrail,uv+vec2(0.,d.y)).r);
    track.rg += slope*1.75;
    track.b = max(track.b, (128./255.-pressed)*1.35);
  }
`;
