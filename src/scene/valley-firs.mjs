/**
 * Photographed mountain firs (Stierberg Sunrise, Poly Haven, CC0), cut out by
 * scripts/realism/firs.py. Each card bulges like the crown it shows and turns
 * only part of the way to the lens, so the trees keep parallax in the flight.
 * One instanced draw, sorted from the player's eye for clean edges in the
 * backdrop that is captured there.
 */
import * as THREE from 'three';
import { CLEARING_POS } from './valley-geo.mjs';

// Visible crown height as a fraction of its atlas cell, and half width.
const LOOKS = [
  [0.93, 0.25], [0.95, 0.27], [0.90, 0.33], [0.80, 0.34], [0.88, 0.35], [0.95, 0.23], [0.92, 0.21], [0.91, 0.23],
];

const PLACE = /* glsl */ `
  attribute vec4 aSpot;  // foot, height of the atlas cell in metres
  attribute vec4 aLook;  // atlas column and row, mirrored, tint
  attribute vec2 aHabit; // crown height, half width in the cell
  uniform vec4 uFace;    // xz: point the cards face at rest, y: turn to the lens, w: roundness
  uniform float uTime;
  varying vec2 vUv;
  varying float vTint;
  vec3 placeFir(vec3 lens) {
    vUv = vec2(position.x * aLook.z + 0.5, position.y);
    vUv = (vUv + aLook.xy) * vec2(0.25, 0.5);
    vTint = aLook.w;
    vec2 rest = normalize(uFace.xz - aSpot.xz);
    vec2 live = normalize(lens.xz - aSpot.xz + vec2(1e-4));
    vec2 f = normalize(mix(rest, live, uFace.y));
    float up = position.y / aHabit.x;
    float r = aHabit.y * max(0., 1. - up) + 0.02;
    float bulge = sqrt(max(0., r * r - position.x * position.x)) * uFace.w;
    float sway = 0.0026 * up * up * sin(uTime * 0.71 + dot(aSpot.xz, vec2(0.27, 0.19)));
    vec2 across = vec2(f.y, -f.x) * (position.x + sway) + f * bulge;
    return aSpot.xyz + aSpot.w * vec3(across.x, position.y, across.y);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform sampler2D uFirs;
  uniform vec3 uSunDir;
  varying vec2 vUv;
  varying float vTint;
  varying vec3 vWorld;
  varying float vUp;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float needles(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
  }
  void main() {
    // Leave early where the card is empty: crumbs of the matte and clear air.
    float cover = textureLod(uFirs, vUv, 5.2).a;
    float hold = smoothstep(0.38, 0.58, cover + 0.62 * vUp * vUp);
    vec2 texel = max(abs(dFdx(vUv)), abs(dFdy(vUv))) * vec2(4096., 2048.);
    if (hold < 0.01) discard;
    // Near the lens one texel covers a whole twig. Comb the edge and the tone
    // along the hanging boughs, so it frays into needles and not into blobs.
    vec2 local = fract(vUv * vec2(4., 2.)) - vec2(0.5, 0.);
    vec2 along = normalize(vec2(sign(local.x) * 0.92, -0.38 - 0.5 * local.y));
    vec2 comb = vec2(dot(local, vec2(-along.y, along.x)), dot(local, along)) * 1024.;
    float zoom = 1. - smoothstep(0.7, 1.6, max(texel.x, texel.y));
    float lod = max(0., log2(max(texel.x, texel.y)));
    float fray = 0.;
    if (zoom > 0.) fray = ((needles(comb * vec2(0.62, 0.075)) - 0.5) * 6. + (needles(comb * vec2(1.7, 0.21) + 31.) - 0.5) * 4.)
      * zoom * (1. - smoothstep(0.62, 0.97, cover));
    vec4 fir = texture2D(uFirs, vUv - along * fray / vec2(4096., 2048.));
    // A crown is closed. Shut the small holes that the matte left near its edge.
    fir.a = max(fir.a, smoothstep(0.68, 0.80, textureLod(uFirs, vUv, 4.4).a));
    // Foliage repeats at a finer scale. Lay the inside of a crown over itself.
    if (zoom > 0.) {
      vec2 fine = abs(fract(local * 3.1 + vTint * 7.) * 2. - 1.) * vec2(0.26, 0.32) + vec2(0.37, 0.12);
      float twig = dot(textureLod(uFirs, (fine + vec2(1., 1.)) * vec2(0.25, 0.5), 0.6).rgb, vec3(0.3, 0.6, 0.1));
      fir.rgb *= mix(1., clamp(0.45 + twig * 6.5, 0.5, 1.9), 0.62 * zoom);
    }
    // Mips thin out needles. Restore their coverage with distance.
    float a = fir.a * (1. + 0.22 * lod) * smoothstep(0.004, 0.045, vUp) * hold;
    #ifdef BACKDROP
      a = smoothstep(0.30, 0.80, a);
      if (a < 0.02) discard;
    #else
      a = clamp((a - 0.42) / max(fwidth(a), 0.05) + 0.5, 0., 1.);
      if (a < 0.05) discard;
    #endif
    vec3 ray = vWorld - cameraPosition;
    float d = length(ray);
    ray /= d;
    float mu = dot(ray, uSunDir);
    float into = pow(max(mu, 0.), 5.);
    // The photograph already holds the blue skylight, the occlusion inside
    // the crown and the shade under each bough.
    vec3 col = fir.rgb * vTint * vec3(1.02, 1.0, 1.02) * (0.62 + 0.38 * smoothstep(0., 0.35, vUp));
    float snow = smoothstep(0.10, 0.42, dot(fir.rgb, vec3(0.3, 0.5, 0.2)));
    // Thin shoots at the rim pass the low sun. The dense crown does not.
    float thin = (1. - smoothstep(0.42, 0.97, cover)) * smoothstep(0.08, 0.22, vUp);
    col += vec3(1.05, 0.56, 0.20) * into * thin * (0.16 + 1.5 * fir.g + 0.55 * snow);
    // With the sun behind the lens, its light lands on the near side.
    col += fir.rgb * vec3(2.4, 1.45, 0.66) * smoothstep(0.1, -0.7, mu) * 0.8;
    float haze = 1. - exp(-max(0., d - 12.) * (0.0030 + 0.0036 * exp(-max(0., vWorld.y) * 0.13)));
    vec3 air = vec3(0.27, 0.36, 0.49) + vec3(0.66, 0.40, 0.19) * into;
    col = mix(col, air, haze);
    gl_FragColor = vec4(col, a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function card(columns, rows) {
  const geo = new THREE.PlaneGeometry(1, 1, columns, rows).translate(0, 0.5, 0);
  geo.deleteAttribute('normal');
  geo.deleteAttribute('uv');
  return geo;
}

export async function buildPhotoFirs(scene, shared, plan) {
  const loader = new THREE.TextureLoader();
  const map = await loader.loadAsync('/assets/valley/firs.webp');
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const rng = (n => () => ((n = (Math.imul(n, 48271) + 11) >>> 0) / 4294967296))(90217);
  const trees = [];
  for (const [tier, list] of Object.entries({ hero: [...plan.heroA, ...plan.heroB], mid: plan.mid, far: plan.far })) {
    for (const t of list) {
      const roll = rng();
      const look = tier === 'hero' ? [1, 0, 2, 5, 3][Math.floor(roll * 5)] : Math.floor(roll * 8);
      const [crown, half] = LOOKS[look];
      // Real spruces of this size stand 13 to 21 m above the snow.
      const height = t.scale * (tier === 'hero' ? 14.8 : 14.2) * (0.92 + 0.2 * rng());
      trees.push({ ...t, look, crown, half, cell: height / crown, flip: rng() < 0.5 ? -1 : 1, tint: 0.80 + 0.36 * rng() });
    }
  }
  const eye = CLEARING_POS;
  trees.sort((a, b) => Math.hypot(b.x - eye.x, b.z - eye.z) - Math.hypot(a.x - eye.x, a.z - eye.z));

  const base = card(8, 10);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.setAttribute('position', base.attributes.position);
  const put = (name, size, pick) => geo.setAttribute(name,
    new THREE.InstancedBufferAttribute(Float32Array.from(trees.flatMap(pick)), size));
  put('aSpot', 4, t => [t.x, t.y - 0.022 * t.cell, t.z, t.cell]);
  put('aLook', 4, t => [t.look % 4, 1 - Math.floor(t.look / 4), t.flip, t.tint]);
  put('aHabit', 2, t => [t.crown, t.half]);
  geo.instanceCount = trees.length;

  const uniforms = {
    uFirs: { value: map }, uSunDir: shared.uSunDir, uTime: shared.uTime,
    uFace: { value: new THREE.Vector4(eye.x - 1.5, 0.6, 9, 0.35) },
  };
  const vertexShader = PLACE + /* glsl */ `
    varying vec3 vWorld;
    varying float vUp;
    void main() {
      vWorld = placeFir(cameraPosition);
      vUp = position.y;
      gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.);
    }`;
  const common = { uniforms, vertexShader, fragmentShader: FRAGMENT, side: THREE.DoubleSide };
  const live = new THREE.ShaderMaterial({ ...common, alphaToCoverage: true });
  const still = new THREE.ShaderMaterial({ ...common, defines: { BACKDROP: 1 }, transparent: true, depthWrite: true });
  const shade = new THREE.ShaderMaterial({
    uniforms: { ...uniforms, uFace: { value: new THREE.Vector4(0, 1, 0, 0) } }, side: THREE.DoubleSide,
    vertexShader: PLACE + /* glsl */ `
      uniform vec3 uSunDir;
      void main() {
        vec3 p = placeFir(aSpot.xyz + uSunDir * 100.);
        gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
      }`,
    fragmentShader: /* glsl */ `
      #include <packing>
      uniform sampler2D uFirs;
      varying vec2 vUv;
      varying float vTint;
      void main() {
        if (texture2D(uFirs, vUv).a < 0.4) discard;
        gl_FragColor = packDepthToRGBA(gl_FragCoord.z);
      }`,
  });

  const group = new THREE.Group();
  group.name = 'ValleyPhotoFirs';
  const mesh = new THREE.Mesh(geo, live);
  mesh.name = 'PhotoFirs';
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  mesh.customDepthMaterial = shade;
  const heroes = new THREE.Group();
  group.add(mesh, heroes);
  scene.add(group);
  const count = list => list.length;
  return {
    group, heroes, source: 'photo-firs',
    cull(camera) { camera.updateMatrixWorld(); },
    // The backdrop is captured once, from the eye the trees are sorted for.
    backdrop(on) {
      mesh.material = on ? still : live;
      uniforms.uFace.value.y = on ? 1 : 0.6;
      uniforms.uFace.value.w = on ? 0 : 0.35;
    },
    counts: {
      hero: count(plan.heroA) + count(plan.heroB), mid: count(plan.mid), far: count(plan.far), total: trees.length,
    },
    dispose() {
      group.removeFromParent();
      for (const d of [geo, base, live, still, shade, map]) d.dispose();
    },
  };
}
