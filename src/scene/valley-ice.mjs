/** Thin fractured pans trapped in the lee of the bank. */
import * as THREE from 'three';
import { bankDistance, makeRng, noise2D, riverCenter, riverHalfWidth, shoreOffset, smoothstep } from './valley-geo.mjs';

// Clip to the perpendicular bisector between two freezing centres.
function cut(poly, seed, other) {
  const dx = other.x - seed.x, dz = other.z - seed.z;
  const mx = seed.x + dx/2, mz = seed.z + dz/2;
  const distance = p => (p.x-mx)*dx + (p.z-mz)*dz;
  const out = [];
  let a = poly.at(-1);
  for (const b of poly) {
    const da = distance(a), db = distance(b);
    if (da <= 0) out.push(a);
    if ((da <= 0) !== (db <= 0)) {
      const t = da / (da-db);
      out.push({ x: a.x + t*(b.x-a.x), z: a.z + t*(b.z-a.z) });
    }
    a = b;
  }
  return out;
}

// Small secondary cracks fork off the main pressure seams. Paint once at
// texel scale and filter them down to keep the fine lines stable in motion.
function iceFissures() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  const rng = makeRng(11859);
  ctx.fillStyle = '#000';
  ctx.fillRect(0,0,1024,1024);
  function split(x,z,a,length,level) {
    const count = 3 + Math.ceil(length/12);
    for (let i = 0; i < count; i++) {
      a += (rng()-0.5)*0.46;
      const u = x + Math.cos(a)*length/count;
      const v = z + Math.sin(a)*length/count;
      ctx.strokeStyle = 'rgba(255,255,255,' + (0.24 + rng()*0.63) + ')';
      ctx.lineWidth = (0.06 + level*0.45)*(1-i/count) + 0.42;
      ctx.beginPath();
      ctx.moveTo(x,z);
      ctx.lineTo(u,v);
      ctx.stroke();
      x = u;
      z = v;
      if (level && rng()<0.14) split(x,z,a+(rng()<0.5?1:-1)*(0.44+rng()),length*0.34,level-1);
    }
  }
  for (let i = 0; i < 69; i++) split(rng()*1024,rng()*1024,rng()*6.28,45+rng()*209,2);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

export function buildShoreIce(textures) {
  const positions = [], colors = [], indices = [];
  const rng = makeRng(779);
  for (const side of [-1,1]) {
    const cells = [];
    for (let z = -65; z < 24; z += 0.14 + rng()**2*0.75) {
      const shore = riverCenter(z) + side*(riverHalfWidth(z) + shoreOffset(z,side));
      for (let row = -3; row < 7; row++) {
        cells.push({ x: shore - side * (row*0.29 + (rng()-0.5)*0.39), z: z + rng()*0.47 });
      }
    }
    for (const seed of cells) {
      const { x,z } = seed;
      const d = -bankDistance(x,z);
      const reach = 0.23 + 1.17*noise2D(z*0.29,side*5.11) + 0.47*noise2D(z*0.93,side)
        + (side > 0 ? 0.74 * Math.exp(-z*z/3) : 0);
      if (d > reach + rng()*0.26 || d < -0.8 || (d > 0.5 && rng() < 0.09)) continue;
      let poly = [{x:x-1,z:z-1},{x:x-1,z:z+1},{x:x+1,z:z+1},{x:x+1,z:z-1}];
      for (const other of cells) {
        if (Math.abs(other.z-z) > 2.8 || other === seed) continue;
        poly = cut(poly,seed,other);
      }
      if (poly.length < 3) continue;
      // Broken edges share the same world-space distortion between cells.
      const chipped = [];
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const steps = Math.ceil(Math.hypot(b.x-a.x,b.z-a.z)/0.058);
        for (let j = 0; j < steps; j++) {
          const u = a.x + (b.x-a.x)*j/steps;
          const v = a.z + (b.z-a.z)*j/steps;
          chipped.push({
            x: u + 0.038 * noise2D(u*12,v*12),
            z: v + 0.036 * noise2D(u*11-7.3,v*11+12.1),
          });
        }
      }
      poly = chipped;
      const ice = rng();
      // One frozen sheet: only the outer plates have broken away and lifted.
      const loose = smoothstep(0.35, 0.9, d / reach);
      const height = 0.014 + 0.018 * ice * loose;
      const tilt = (rng() - 0.5) * 0.016 * loose;
      const size = 1.004 - (rng() ** 9) * 0.23 * loose;
      const frost = (1 - smoothstep(-0.25,0.75,d)) * 0.76 + 0.22*(ice*loose + 0.5*(1-loose));
      const first = positions.length / 3;
      positions.push(x,height,z);
      colors.push(0,frost,0);
      for (const [scale,drop,edge] of [[size*0.97,0,0], [size,0.002*loose,loose], [size*0.99,0.09,0.1]]) {
        for (const pt of poly) {
          const px = x + (pt.x-x)*scale, pz = z + (pt.z-z)*scale;
          positions.push(px,height + tilt*(px-x) - drop,pz);
          colors.push(edge,frost,drop > 0.05 ? 1 : 0);
        }
      }
      const n = poly.length;
      for (let i = 0; i < n; i++) {
        const a = first + i + 1, b = first + (i+1)%n + 1;
        indices.push(first,a,b, a,a+n,b, b,a+n,b+n, a+n,a+2*n,b+n, b+n,a+2*n,b+2*n);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, roughness: 0.27,
    transparent: true, opacity: 0.62, envMapIntensity: 0.14,
  });
  const fissures = iceFissures();
  mat.addEventListener('dispose', () => fissures.dispose());
  mat.onBeforeCompile = shader => {
    shader.uniforms.uFissures = { value: fissures };
    shader.uniforms.uVeins = { value: textures.cliff };
    shader.vertexShader = 'varying vec3 vIce;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvIce = position;');
    shader.fragmentShader = 'varying vec3 vIce; uniform sampler2D uVeins,uFissures;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `
        float veins = texture2D(uVeins, vIce.xz * vec2(0.76,1.45)).g;
        float cracks = texture2D(uFissures,vIce.xz*0.44).r;
        float rim = smoothstep(0.49,1.,vColor.r + 0.91*(veins - 0.26));
        float frost = smoothstep(0.22,0.89,vColor.g + (veins-0.21)*1.01);
        vec3 glass = mix(vec3(0.012,0.034,0.048),vec3(0.50,0.63,0.77),frost);
        float white = min(1.,rim*0.10*veins+0.9*cracks);
        diffuseColor.rgb = mix(glass,vec3(0.77,0.95,1.),white) * (1.-0.85*vColor.b);
        diffuseColor.a = 0.29 + 0.65*max(max(white,frost),vColor.b);
      `).replace('#include <roughnessmap_fragment>', 'float roughnessFactor = 0.17 + 0.41*frost;');
  };
  const mesh = new THREE.Mesh(geo,mat);
  mesh.name = 'FracturedShoreIce';
  mesh.renderOrder = 4;
  mesh.receiveShadow = true;
  return mesh;
}
