/**
 * Winter growth on TreeGen's blue, Norway and white spruce skeletons.
 * Keep the trunk, annual branch attachments and species-specific shoot atlas.
 * Retrain the wood into hanging fans, then settle a separate skin of powder
 * over each fan. The small tree uses just one pad per main branch.
 */
import * as THREE from 'three';
import { clamp, makeRng } from './valley-geo.mjs';

const V = THREE.Vector3;
const up = new V(0, 1, 0);
const tau = Math.PI * 2;

// The GLB packer writes connected branch tubes in growth order. Each starts
// with a fresh set of indices. The first tube is the continuous leader.
function readSkeleton(wood, mid) {
  const { position: p, uv } = wood.attributes;
  const idx = wood.index.array;
  const spans = [];
  let first = 0;
  let last = 0;
  for (let i = 0; i < idx.length; i += 3) {
    const lo = Math.min(idx[i], idx[i + 1], idx[i + 2]);
    if (lo > last) {
      spans.push({ first, last, end: i });
      first = lo;
    }
    last = Math.max(last, idx[i], idx[i + 1], idx[i + 2]);
  }
  spans.push({ first, last, end: idx.length });

  const trunk = spans.shift();
  const trunkHeight = p.getY(trunk.last);
  const trunkPos = p.array.slice(0, 3 * (trunk.last + 1));
  for (let i = 0; i < trunkPos.length; i += 3) {
    trunkPos[i] *= 0.69;
    trunkPos[i + 2] *= 0.69;
  }
  const stem = new THREE.BufferGeometry();
  stem.setAttribute('position', new THREE.BufferAttribute(trunkPos, 3));
  stem.setAttribute('uv', new THREE.BufferAttribute(uv.array.slice(0, 2 * (trunk.last + 1)), 2));
  stem.setIndex(new THREE.BufferAttribute(idx.slice(0, trunk.end), 1));
  stem.computeVertexNormals();

  // Find ring centres at the seam, where the circumferential UV wraps.
  const centres = [];
  let sum = new V();
  let n = 0;
  for (let i = 0; i <= trunk.last; i++) {
    if (i === trunk.last || uv.getX(i + 1) < uv.getX(i)) {
      centres.push(sum.divideScalar(n));
      sum = new V();
      n = 0;
    } else {
      sum.add(new V().fromBufferAttribute(stem.attributes.position, i));
      n++;
    }
  }
  function axis(y) {
    const i = Math.max(1, centres.findIndex(c => c.y >= y));
    const a = centres[i - 1], b = centres[i];
    if (y >= trunkHeight) return centres.at(-1).clone().setY(y);
    return a.clone().lerp(b, (y - a.y) / (b.y - a.y));
  }
  const arms = [];
  for (const { first, last } of spans) {
    // Primary shoots have more radial and longitudinal segments than twigs.
    if (last - first < (mid ? 11 : 25) || p.getY(first) < 0.6) continue;
    const tip = new V().fromBufferAttribute(p, last);
    const y = p.getY(first);
    const delta = tip.sub(new V().fromBufferAttribute(p, first));
    arms.push({ y, angle: Math.atan2(delta.z, delta.x), length: Math.hypot(delta.x, delta.z) });
  }
  if (arms.length < 20 || centres.length < 3) throw new Error('Unsupported TreeGen branch topology');
  return { stem, axis, arms, height: trunkHeight };
}

function batch() {
  const pos = [], uv = [], shade = [], index = [];
  function vertex(p, u, v, ao) {
    pos.push(p.x, p.y, p.z);
    uv.push(u, v);
    shade.push(ao);
  }
  function mesh() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('exposure', new THREE.Float32BufferAttribute(shade, 1));
    g.setIndex(index);
    g.computeVertexNormals();
    return g;
  }
  return { vertex, index, mesh, count: () => shade.length };
}

function grow({ height, axis, arms }, mid, seed) {
  const rng = makeRng(seed);
  const wood = batch(), snow = batch(), needle = batch();
  const twigRng = makeRng(seed + 109);
  const norway = seed === 412;

  // Roll soft snow over the tips. A broken scalloped edge and an undercut
  // follow the branch in local space, even when it sways or rotates.
  function tube(target, path, side, width, thickness, steps, sides, ao, powder) {
    const start = target.count();
    const phase = rng() * tau;
    for (let j = 0; j <= steps; j++) {
      const t = powder ? 0.5 - 0.5 * Math.cos(Math.PI * j / steps) : j / steps;
      const tangent = path(Math.min(1,t + 0.08)).sub(path(Math.max(0,t - 0.08))).normalize();
      const top = side.clone().cross(tangent).normalize();
      const center = path(t);
      const wave = Math.sin(phase + t * 12) * 0.14 + Math.sin(phase * 3 + t * 23) * 0.09;
      const taper = powder
        ? Math.pow(Math.max(0.00001, Math.sin(t * Math.PI)), 0.39) * (1.22 - t * 0.54 + wave)
        : 1 - 0.94 * t;
      if (powder) center.y += thickness * (0.87 + 0.14 * taper + wave * 0.52);
      for (let i = 0; i < sides; i++) {
        const angle = i / sides * tau;
        const x = Math.cos(angle);
        const y = Math.sin(angle);
        const p = center.clone().addScaledVector(side, x * width * taper * (powder ? 0.89 + rng() * 0.22 : 1));
        p.addScaledVector(top,thickness * taper * y * (powder ? 0.93 + rng() * 0.14 : 1));
        const exposure = ao * (0.42 + 0.58 * Math.sqrt(t));
        target.vertex(p, i / sides, t * 1.5, exposure);
        if (j === steps) continue;
        const a = start + j * sides + i;
        const b = start + j * sides + (i + 1) % sides;
        target.index.push(a, a + sides, b, b, a + sides, b + sides);
      }
    }
  }

  // An atlas tile starts at its stem and carries the complete branching
  // pattern and needles of one TreeGen shoot. Turn it towards gravity.
  function spray(base, dir, side, size, ao, fine = false) {
    const k = needle.count();
    const random = fine ? twigRng : rng;
    const u = fine || random() < 0.58 ? 0 : 0.5;
    const v = random() < 0.5 ? 0 : 0.5;
    const span = size * (0.28 + 0.21 * random());
    const tip = base.clone().addScaledVector(dir, size);
    for (const s of [-1, 1]) {
      const x = u + (s < 0 ? 0.004 : 0.496);
      needle.vertex(base.clone().addScaledVector(side, s * span), x, v + 0.003, ao * 0.55);
      needle.vertex(tip.clone().addScaledVector(side, s * span), x, v + 0.497, ao);
    }
    needle.index.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
  }

  // Broken, defoliated whorls at the base of the trunk.
  if (!mid) {
    for (let i = 0; i < 19; i++) {
      const root = axis(0.86 + rng() * (norway ? 2.46 : 1.78));
      const dir = new V(Math.cos(i * 2.4), -0.15 - rng() * 0.9, Math.sin(i * 2.4));
      const side = dir.clone().cross(up).normalize();
      const length = 0.3 + rng() ** 2 * 1.38;
      const path = t => root.clone().addScaledVector(dir, t * length).addScaledVector(up, t * t * 0.18);
      tube(wood, path, side, 0.05, 0.045, 4, 5, 0.8, false);
      for (let j = 0; j < 4; j++) {
        const fork = path(0.3 + j * 0.16);
        const end = dir.clone().multiplyScalar(0.22).addScaledVector(side, (j % 2 - 0.5) * 0.44);
        end.y += rng() * 0.3;
        tube(wood, t => fork.clone().addScaledVector(end, t), side, 0.013, 0.012, 1, 3, 0.9, false);
      }
    }
  }

  for (const arm of arms) {
    if (!mid && arm.y < (norway ? 3.8 : 2.75)) continue;
    const count = mid ? 2 : 3;
    for (let k = 0; k < count; k++) {
      const y = arm.y + (rng() - 0.5) * 0.26;
      const root = axis(y);
      const angle = arm.angle + k * tau / count + (rng() - 0.5) * 0.62;
      const radial = new V(Math.cos(angle), 0, Math.sin(angle));
      const side = radial.clone().cross(up);
      const low = clamp(1 - y / height, 0, 1);
      const envelope = 0.06 + (norway ? 3.43 : 3.13) * Math.pow(low, 0.85);
      const len = (envelope * 0.71 + Math.min(arm.length, envelope * 1.22) * 0.29) * (0.66 + rng() * 0.53);
      const load = 0.77 + rng() * 0.59;
      const drop = (0.18 + rng() * 0.27 + low * 0.14 + (norway ? 0.08 : 0)) * len;
      const bend = (rng() - 0.5) * 0.32 * len;
      const sz = Math.min(1.16, Math.sqrt(len * 0.61));
      const ao = (0.63 + 0.41 * rng()) * (1 - 0.23 * low);
      const path = t => root.clone().addScaledVector(radial, t * len)
        .addScaledVector(side, bend * t * t)
        .addScaledVector(up, -drop * (0.60 * t + 0.98 * t * t - 0.72 * t ** 4));
      if (!mid) tube(wood, path, side, sz * 0.047, sz * 0.054, 3, 3, ao, false);
      const snowy = rng() < (norway ? 0.79 : 0.92);
      if (snowy) {
        const from = 0.05 + rng() * 0.31;
        const reach = 0.93 + rng() * 0.18;
        tube(snow, t => path(from + (reach - from) * t), side,
          sz * (mid ? 0.40 : 0.34) * load, sz * 0.207 * load, mid ? 4 : 11, mid ? 4 : 8, ao, true);
      }

      const forks = mid ? 5 : 8 + Math.floor(len * 2.5);
      for (let j = 0; j < forks; j++) {
        const t = 0.04 + (j + rng()) / forks * 0.95;
        const base = path(t);
        const sign = j % 2 ? 1 : -1;
        const size = sz * (1.03 - 0.43 * t) * (0.65 + 0.48 * rng());
        const fork = radial.clone().multiplyScalar(0.28 + rng() * 0.45)
          .addScaledVector(side, sign * (0.39 + rng() * 0.5)).normalize();
        const across = fork.clone().cross(up);
        const dir = fork.clone().addScaledVector(up, -0.31 - rng() * 0.72).normalize();
        const ex = ao * (0.36 + 0.64 * t);
        spray(base, dir, across, size * (mid ? 1.56 : 1.19), ex);
        if (mid) continue;
        const twig = base.clone().addScaledVector(dir, 0.47 * size);
        const hang = fork.clone().multiplyScalar(0.31).addScaledVector(up, -0.96);
        spray(twig, hang, across.clone().addScaledVector(fork, rng() - 0.5).normalize(), size * 0.84, ex);
        spray(base, dir, across.clone().multiplyScalar(0.32).addScaledVector(up, 0.87), size, ex);
        // Short fine tips give the lower edge of each spray a broken fringe.
        if (j % 2) {
          const tip = twig.clone().addScaledVector(hang, 0.56 * size);
          const curl = hang.clone().addScaledVector(across, twigRng()-0.5).normalize();
          spray(tip, curl, across, size * (0.37 + 0.39 * twigRng()), ex, true);
        }
        if (snowy && j % 3 === 1 && rng() < 0.88) {
          tube(snow, a => base.clone().addScaledVector(dir, a * size * 0.86),
            across, 0.235 * size, 0.196 * load * size, 5, 6, ex, true);
        }
      }
      spray(path(0.78), radial.clone().addScaledVector(up, 0.09), side, sz * 0.76, ao);
    }
  }
  // The last year's growth forms a thin spike above the highest whorl.
  for (let i = 0; i < 32; i++) {
    const r = new V(Math.cos(i * 2.4), 0, Math.sin(i * 2.4));
    const h = height + 0.26 - i * 0.053;
    spray(axis(h), r.clone().multiplyScalar(i * 0.020).addScaledVector(up, 1.32 - i * 0.053), r.cross(up), 0.13 + 0.40 * Math.sqrt(i / 32), 1);
  }
  return { wood: mid ? null : wood.mesh(), snow: snow.mesh(), needle: needle.mesh() };
}

function spruceMaterial(kind, map, shared) {
  const leaf = kind === 'needle';
  const powder = kind === 'snow';
  const mat = new THREE.MeshLambertMaterial({
    map,
    side: leaf ? THREE.DoubleSide : THREE.FrontSide,
    alphaTest: leaf ? 0.24 : 0,
    alphaToCoverage: leaf,
    fog: false,
  });
  mat.customProgramCacheKey = () => 'valley-spruce-' + kind;
  mat.onBeforeCompile = shader => {
    shader.uniforms.uSunDir = shared.uSunDir;
    shader.uniforms.uTime = shared.uTime;
    const varyings = `
      varying vec3 vTreePos;
      varying vec3 vTreeN;
      varying vec2 vGrowth;
      uniform vec3 uSunDir;
    `;
    shader.vertexShader = varyings + `
      uniform float uTime;
      attribute float exposure;
    ` + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vec3 origin = instanceMatrix[3].xyz;
      float sway = 0.00037 * position.y * position.y;
      transformed.x += sway * sin(uTime * 0.83 + dot(origin.xz, vec2(0.27,0.19)));
      vTreePos = (instanceMatrix * vec4(transformed,1.)).xyz;
      vTreeN = mat3(instanceMatrix) * objectNormal;
      vec2 radial = normalize(vTreePos.xz - origin.xz + vec2(0.0001));
      vGrowth = vec2(exposure, dot(radial, uSunDir.xz));
    `);
    shader.fragmentShader = varyings + shader.fragmentShader
    .replace('#include <map_fragment>', leaf ?
      'diffuseColor *= texture2D(map,vMapUv,-0.42);' : '#include <map_fragment>')
    .replace('#include <alphatest_fragment>', leaf ? `
      diffuseColor.a = smoothstep(0.16,0.81,diffuseColor.a);
      if (diffuseColor.a < 0.03) discard;
    ` : '')
    .replace('void main() {', `
      #include <shadowmask_pars_fragment>
      void main() {
    `).replace('#include <opaque_fragment>', `
      float ao = vGrowth.x;
      vec3 n = normalize(vTreeN);
      float light = getShadowMask();
      float facing = max(0.,dot(n,uSunDir));
      vec3 ray = vTreePos - cameraPosition;
      float d = length(ray);
      float mu = max(0., dot(ray/d, uSunDir));
      float rim = pow(mu, 5.);
      float outer = smoothstep(-0.6,0.85,vGrowth.y);
      vec3 direct = vec3(2.5,1.40,0.51) * light;
      ${powder ? `
        float sky = smoothstep(-0.69,0.89,n.y + 0.24*dot(n,uSunDir));
        vec3 bounce = mix(vec3(0.016,0.042,0.087),vec3(0.41,0.61,0.92),sky);
        outgoingLight = bounce * (0.12 + ao * ao * 1.22);
        outgoingLight += direct * (facing + 0.16 * outer * rim) * (0.18 + ao);
      ` : leaf ? `
        float shoot = dot(diffuseColor.rgb, vec3(0.5,1.8,0.6));
        vec3 spruce = vec3(0.022,0.058,0.059) * (0.32 + 2.45 * shoot);
        outgoingLight = spruce * (0.22 + ao * ao * (1.25 + outer * 0.41));
        outgoingLight += direct * (vec3(0.078,0.084,0.039) * (0.2 + 0.6 * outer)
                         + vec3(0.52,0.43,0.16) * rim * (0.21 + outer)) * ao * (0.4 + shoot);
      ` : `
        vec3 bark = mix(vec3(0.13,0.083,0.047),diffuseColor.rgb,0.5);
        outgoingLight = bark * (vec3(0.10,0.14,0.18) * ao + direct * facing);
      `}
      // Low blue vapour between rows. Forward scatter warms only the sun gap.
      float haze = 1. - exp(-max(0.,d-15.) * (0.0016 + 0.0025 * exp(-max(0.,vTreePos.y)*0.18)));
      outgoingLight = mix(outgoingLight, vec3(0.17,0.31,0.49) + vec3(0.30,0.17,0.065) * rim, haze);
      outgoingLight += vec3(1.,0.52,0.15) * 0.19 * exp((mu-1.) * 81.) * smoothstep(8.,36.,d);
      #include <opaque_fragment>
    `);
  };
  return mat;
}

export function winterSpruce(tree, shared, seed) {
  const mid = seed === 908;
  let bark, leaf;
  tree?.traverse(obj => {
    if (!obj.isMesh) return;
    if (obj.name === 'leaf') leaf = obj;
    else if (obj.name === 'bark') bark = obj;
  });
  const data = bark ? readSkeleton(bark.geometry, mid) : fallbackSkeleton(seed);
  const parts = grow(data, mid, seed);
  parts.stem = data.stem;
  parts.stem.setAttribute('exposure', new THREE.Float32BufferAttribute(
    new Float32Array(parts.stem.attributes.position.count).fill(0.85), 1));
  const result = {};
  const textures = new Set();
  for (const [kind, geometry] of Object.entries(parts)) {
    if (!geometry) continue;
    const map = kind === 'needle' ? leaf?.material.map ?? fallbackSpray()
      : kind === 'snow' ? null : bark?.material.map ?? null;
    if (map) textures.add(map);
    result[kind] = { geometry, material: spruceMaterial(kind, map, shared) };
  }
  for (const src of [bark, leaf]) {
    if (!src) continue;
    for (const value of Object.values(src.material)) {
      if (value?.isTexture && !textures.has(value)) value.dispose();
    }
    src.geometry.dispose();
    src.material.dispose();
  }
  return result;
}

// A source checkout may have no generated assets. Keep the same snow and
// branch meshes with a synthetic axis and a simple branching shoot then.
function fallbackSkeleton(seed) {
  const height = seed === 412 ? 16 : 14.5;
  const stem = new THREE.CylinderGeometry(0.025, 0.235, height, 10).translate(0, height / 2, 0);
  const arms = Array.from({ length: 49 }, (_, i) => ({
    y: 1.75 + (height - 1.75) * i / 49, angle: i * 2.4, length: 2.8 * (1 - i / 49),
  }));
  return { stem, arms, height, axis: y => new V(0, y, 0) };
}

function fallbackSpray() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.strokeStyle = '#39594e';
  ctx.lineWidth = 3;
  for (let x of [64,192]) for (let y of [0,128]) {
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.lineTo(x,y + 124);
    for (let i = 0; i < 50; i++) {
      ctx.moveTo(x,y + 2 * i);
      ctx.lineTo(x + (i % 2 ? 1 : -1) * (52 - i * 0.88), y + 2 * i + 22);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
