/**
 * Realistic black bear close-up scene for Play Dead (`--scene bear-close`).
 *
 * Exposes one clean scene interface:
 *   - load(options)
 *   - pose(presetOrOptions)
 *   - update(dtSec, state)
 *   - dispose()
 *
 * First-person view lying on your back in a snowy winter forest by a river:
 * a curious black bear leans over your face at ~30 cm (and 15 cm muzzle macro),
 * with original multi-shell bone-skinned fur, snow grains caught in the coat,
 * a wet pebbled leather nose, glossy eyes with cornea and winter sky/snow
 * reflections, dark wet eyelid rims, sparse whiskers, backlit breath steam,
 * low golden sun from behind-and-one-side, cool blue snow fill, blurred dark
 * spruces, and depth-blurred falling snow.
 */

import * as THREE from 'three';
import { loadAnimal } from '../load-animal.js';
import {
  analyzeBearSurface,
  buildBearShellFur,
  enhanceBearBaseMaterial,
} from './shell-fur.mjs';
import { buildWinterForestEnvironment } from './bear-close-env.mjs';

const GOOD_CLIPS = ['sniffing-x-5', 'sniffing', 'idle-breathing', 'sitting-breathing', 'snorting'];

/**
 * Create procedural deep espresso-amber black-bear iris texture (dark natural
 * wildlife eye with subtle mahogany fibres, dark limbal ring, near-dark sclera).
 */
function createBearIrisTexture() {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size * 0.5;
  const cy = size * 0.5;

  // Dark brownish-charcoal sclera (black bears show almost no white sclera!)
  ctx.fillStyle = '#0e0b0a';
  ctx.fillRect(0, 0, size, size);

  // Subtle dark outer scleral vascular shading
  const scleraGrad = ctx.createRadialGradient(cx, cy, size * 0.24, cx, cy, size * 0.5);
  scleraGrad.addColorStop(0.0, '#140d0a');
  scleraGrad.addColorStop(0.62, '#110d0b');
  scleraGrad.addColorStop(1.0, '#070606');
  ctx.fillStyle = scleraGrad;
  ctx.fillRect(0, 0, size, size);

  // Rich dark amber-mahogany iris disc
  const irisR = size * 0.34;
  const irisGrad = ctx.createRadialGradient(cx, cy, size * 0.08, cx, cy, irisR);
  irisGrad.addColorStop(0.0, '#361b0a');
  irisGrad.addColorStop(0.45, '#593013');
  irisGrad.addColorStop(0.78, '#3a1d0b');
  irisGrad.addColorStop(0.92, '#140a05');
  irisGrad.addColorStop(1.0, '#080504');
  ctx.fillStyle = irisGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, irisR, 0, Math.PI * 2);
  ctx.fill();

  // Radial organic iris stroma fibres
  let rng = 4201;
  const rand = () => {
    rng = (rng * 1664525 + 1013904223) >>> 0;
    return rng / 4294967296;
  };
  for (let i = 0; i < 240; i += 1) {
    const a = (i / 240) * Math.PI * 2 + (rand() - 0.5) * 0.03;
    const r0 = size * (0.14 + rand() * 0.03);
    const r1 = irisR * (0.78 + rand() * 0.16);
    const bright = rand();
    ctx.strokeStyle =
      bright > 0.65
        ? `rgba(146, 86, 36, ${0.14 + rand() * 0.16})`
        : `rgba(22, 10, 4, ${0.22 + rand() * 0.24})`;
    ctx.lineWidth = 1.2 + rand() * 2.2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // Subtle warm internal caustic glow on lower iris half (from sky/snow entering upper cornea)
  const caustic = ctx.createRadialGradient(cx, cy + irisR * 0.36, 4, cx, cy + irisR * 0.32, irisR * 0.55);
  caustic.addColorStop(0.0, 'rgba(170, 108, 48, 0.36)');
  caustic.addColorStop(1.0, 'rgba(170, 108, 48, 0.0)');
  ctx.fillStyle = caustic;
  ctx.beginPath();
  ctx.arc(cx, cy, irisR * 0.9, 0, Math.PI * 2);
  ctx.fill();

  // Deep velvety black pupil with soft biological border
  const pupilR = size * 0.155;
  const pupilGrad = ctx.createRadialGradient(cx, cy, pupilR * 0.72, cx, cy, pupilR * 1.15);
  pupilGrad.addColorStop(0.0, '#020202');
  pupilGrad.addColorStop(0.82, '#040303');
  pupilGrad.addColorStop(1.0, 'rgba(20, 10, 4, 0)');
  ctx.fillStyle = pupilGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, pupilR * 1.15, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const CORNEA_VERTEX = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalDir;

void main() {
  vLocalDir = normalize(position);
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CORNEA_FRAGMENT = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFillDir;
uniform vec3 uFillColor;
uniform float uBlinkMask;

varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vLocalDir;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = max(dot(N, V), 0.0);

  // Real dark mammal cornea: crystal clear straight-on so the deep espresso-brown
  // iris & velvet-black pupil dominate, with a crisp curved reflection of winter
  // sky, dark spruce horizon, and snowfield + sharp catchlight glint!
  float fresnel = pow(1.0 - ndv, 4.6);

  vec3 R = reflect(-V, N);
  float rElev = R.y;

  // Winter sky + spruce treeline + lower snow reflection inside the tear film
  vec3 skyTop = vec3(0.28, 0.52, 0.88);
  vec3 skyHor = vec3(0.88, 0.92, 0.97);
  vec3 snowGround = vec3(0.68, 0.84, 0.98);
  vec3 envRefl = mix(skyHor, skyTop, smoothstep(0.0, 0.68, rElev));
  float spruceBand = smoothstep(-0.04, 0.06, rElev) * smoothstep(0.26, 0.08, rElev);
  float spruceVar = 0.5 + 0.5 * sin(R.x * 24.0 + R.z * 17.0);
  envRefl = mix(envRefl, vec3(0.02, 0.04, 0.06), spruceBand * (0.72 + 0.25 * spruceVar));
  envRefl = mix(envRefl, snowGround, smoothstep(0.04, -0.22, rElev));

  // Tight natural catchlights (small crisp winter sky window + pinpoint sun + gentle snow arc)
  float sunRefl = max(dot(R, normalize(uSunDir)), 0.0);
  float sunPin = pow(sunRefl, 520.0) * 4.5;
  vec3 skyWinDir = normalize(vec3(-0.24, 0.56, 0.79));
  float skyWin = smoothstep(0.86, 0.955, dot(R, skyWinDir)) * 0.92;
  vec3 snowArcDir = normalize(vec3(0.08, -0.62, 0.78));
  float snowArc = pow(max(dot(R, snowArcDir), 0.0), 42.0) * 0.34;

  // Dark wet limbal tear-meniscus darkening right at outer eye border
  vec3 reflCol = envRefl * (0.14 + 0.72 * fresnel) + vec3(0.95, 0.98, 1.0) * skyWin + uSunColor * sunPin + uFillColor * snowArc;
  float alpha = clamp((0.05 + 0.52 * fresnel + skyWin * 0.72 + sunPin * 0.5 + snowArc * 0.35) * uBlinkMask, 0.0, 0.92);

  // Darken extreme grazing edge into wet dark rim so eyeball merges seamlessly with eyelid margin
  float edgeDark = smoothstep(0.02, 0.30, ndv);
  vec3 finalCol = mix(vec3(0.015, 0.014, 0.018), reflCol, edgeDark);
  alpha = mix(0.75 * uBlinkMask, alpha, edgeDark);

  gl_FragColor = vec4(finalCol, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Build a glossy inner iris + refractive outer cornea eye assembly mounted
 * cleanly on EyeL / EyeR bone in its exact local frame.
 */
function buildBearEyeAssembly(irisTex, sharedUniforms) {
  const group = new THREE.Group();
  const disposables = [];

  // Inner iris + pupil sphere tucked snugly inside the dark wet eyelid margins
  const innerGeo = new THREE.SphereGeometry(0.0114, 28, 22);
  const pos = innerGeo.attributes.position;
  const uv = innerGeo.attributes.uv;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, y, z) || 1;
    const u = 0.5 + (x / r) * 0.56;
    const v = 0.5 + (z / r) * 0.56;
    uv.setXY(i, y > -0.002 ? u : 0.02, y > -0.002 ? v : 0.02);
  }
  uv.needsUpdate = true;

  const innerMat = new THREE.MeshStandardMaterial({
    map: irisTex,
    color: '#c8a88c',
    roughness: 0.32,
    metalness: 0.0,
    envMapIntensity: 0.12,
  });
  const innerMesh = new THREE.Mesh(innerGeo, innerMat);
  group.add(innerMesh);

  // Outer crystal-clear wet cornea dome (NormalBlending -> deep dark soulful eye + crisp catchlight!)
  const corneaGeo = new THREE.SphereGeometry(0.0119, 28, 22);
  const cPos = corneaGeo.attributes.position;
  for (let i = 0; i < cPos.count; i += 1) {
    const y = cPos.getY(i);
    if (y > 0.003) {
      cPos.setY(i, y + (y - 0.003) * 0.08);
    }
  }
  corneaGeo.computeVertexNormals();

  const corneaMat = new THREE.ShaderMaterial({
    vertexShader: CORNEA_VERTEX,
    fragmentShader: CORNEA_FRAGMENT,
    uniforms: {
      uSunDir: sharedUniforms.uSunDir,
      uSunColor: sharedUniforms.uSunColor,
      uFillDir: sharedUniforms.uFillDir,
      uFillColor: sharedUniforms.uFillColor,
      uBlinkMask: sharedUniforms.uBlinkMask,
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });
  const corneaMesh = new THREE.Mesh(corneaGeo, corneaMat);
  corneaMesh.renderOrder = 4;
  group.add(corneaMesh);

  disposables.push(innerGeo, innerMat, corneaGeo, corneaMat);
  return { group, disposables };
}

/**
 * Build delicate, sparse, organically curved bear muzzle whiskers parented to Head.
 */
function buildBearWhiskers(headBone, landmarks) {
  const group = new THREE.Group();
  group.name = 'BearWhiskers';
  const disposables = [];

  const whiskerMat = new THREE.MeshStandardMaterial({
    color: '#1b1613',
    roughness: 0.48,
    metalness: 0.0,
    emissive: '#261d15',
    emissiveIntensity: 0.08,
  });
  const frostWhiskerMat = new THREE.MeshStandardMaterial({
    color: '#6b6764',
    roughness: 0.55,
    metalness: 0.0,
    emissive: '#283038',
    emissiveIntensity: 0.08,
  });
  disposables.push(whiskerMat, frostWhiskerMat);

  headBone.updateWorldMatrix(true, false);
  const invHead = headBone.matrixWorld.clone().invert();
  const midX = landmarks.midX;

  let seed = 8841;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const addStrand = (rootWorld, tipWorld, bendWorld, rRoot, frosted) => {
    const p0 = rootWorld.clone().applyMatrix4(invHead);
    const p2 = tipWorld.clone().applyMatrix4(invHead);
    const p1 = p0.clone().lerp(p2, 0.52).add(bendWorld.clone().transformDirection(invHead).multiplyScalar(0.011));

    const curve = new THREE.QuadraticBezierCurve3(p0, p1, p2);
    const geo = new THREE.TubeGeometry(curve, 7, rRoot, 4, false);
    const pos = geo.attributes.position;
    const pts = curve.getPoints(7);
    const v = new THREE.Vector3();
    for (let i = 0; i <= 7; i += 1) {
      const center = pts[i];
      const taper = 1.0 - (i / 7) * 0.86;
      for (let j = 0; j < 5; j += 1) {
        const idx = i * 5 + j;
        if (idx >= pos.count) continue;
        v.fromBufferAttribute(pos, idx).sub(center).multiplyScalar(taper).add(center);
        pos.setXYZ(idx, v.x, v.y, v.z);
      }
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, frosted ? frostWhiskerMat : whiskerMat);
    mesh.renderOrder = 3;
    group.add(mesh);
    disposables.push(geo);
  };

  // Sparse, soft, naturally drooping muzzle vibrissae (no stiff brow antennas!)
  for (const side of [-1, 1]) {
    for (let row = 0; row < 2; row += 1) {
      const cols = 4;
      for (let col = 0; col < cols; col += 1) {
        const z = 1.158 - col * 0.015 + (rand() - 0.5) * 0.005;
        const y = 0.985 - row * 0.011 + (rand() - 0.5) * 0.004;
        const x = midX + side * (0.044 + col * 0.007 + row * 0.003);
        const len = 0.026 + col * 0.006 + rand() * 0.011;
        const rootW = new THREE.Vector3(x, y, z);
        const tipW = new THREE.Vector3(
          x + side * len * (0.78 + rand() * 0.16),
          y - len * (0.42 + row * 0.16 + rand() * 0.14),
          z + len * (0.06 - col * 0.12),
        );
        const bendW = new THREE.Vector3(side * 0.25, 0.22, 0.35).normalize();
        addStrand(rootW, tipW, bendW, 0.00028, rand() > 0.78);
      }
    }
  }

  headBone.add(group);
  return { group, disposables };
}

export class BearCloseScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = null;
    this.scene = null;
    this.camera = null;

    this.bear = null;
    this.bearRigRoot = null;
    this.bearSkinnedMesh = null;
    this.shellFur = null;
    this.env = null;
    this.bones = new Map();
    this.eyeAssemblies = [];
    this.whiskers = null;
    this.disposables = [];

    this.loaded = false;
    this.disposed = false;
    this.time = 0;

    // Exact rig blink deltas measured from the bear's own snorting clip
    this.lidBlinkDeltas = new Map();
    this.jawRestQuat = new THREE.Quaternion();

    // Active pose / shot configuration
    this.currentPreset = 'front';
    this.poseState = {
      clip: 'sniffing',
      manualBlink: null,
      headTiltDeg: 8.5,
      furEnabled: true,
      cameraOffset: new THREE.Vector3(0, -0.17, 0.34),
      lookOffset: new THREE.Vector3(0, 0.01, -0.05),
      fov: 44,
      focusDist: 0.32,
      swayAmp: 1.0,
      breathEnabled: true,
    };

    // Shared lighting uniforms kept strictly in sync across sky, base bear, fur, cornea, snow & steam
    // Low sun sits behind the bear and to the right (+X, +Y, -Z) so the fur halo glows golden
    // when lying on your back looking up at the bear!
    this.sharedUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.54, 0.44, -0.72).normalize() },
      uSunColor: { value: new THREE.Color('#ffd094').multiplyScalar(2.85) },
      uFillDir: { value: new THREE.Vector3(-0.22, -0.68, 0.70).normalize() },
      uFillColor: { value: new THREE.Color('#84b9ee').multiplyScalar(1.05) },
      uSideRimDir: { value: new THREE.Vector3(-0.84, 0.38, -0.39).normalize() },
      uSideRimColor: { value: new THREE.Color('#8ab9e8').multiplyScalar(0.80) },
      uAmbientSky: { value: new THREE.Color('#345175').multiplyScalar(0.38) },
      uAmbientSnow: { value: new THREE.Color('#4a698a').multiplyScalar(0.48) },
      uSnowAmount: { value: 0.95 },
      uBlinkMask: { value: 1.0 },
    };

    // Saved pre-override bone quaternions so procedural layers NEVER accumulate across frames!
    this._savedBoneQuats = new Map();
    this._steamCooldown = 0;
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._tmpC = new THREE.Vector3();
    this._tmpD = new THREE.Vector3();
    this._tmpE = new THREE.Vector3();
    this._tmpF = new THREE.Vector3();
    this._tmpG = new THREE.Vector3();
    this._tmpH = new THREE.Vector3();
    this._tmpDrawSize = new THREE.Vector2();
    this._tmpQ = new THREE.Quaternion();
    this._tmpQ2 = new THREE.Quaternion();
    this._axisX = new THREE.Vector3(1, 0, 0);
    this._axisY = new THREE.Vector3(0, 1, 0);
    this._axisZ = new THREE.Vector3(0, 0, 1);
  }

  /**
   * Load the packed black bear model, build shell fur, eyes, whiskers, and
   * winter forest environment. Returns `{ ok: true, stats }` or `{ ok: false, reason }`.
   */
  async load({ base = './animals', key = '', width, height, pixelRatio } = {}) {
    if (this.disposed) return { ok: false, reason: 'Scene disposed.' };

    const cleanKey = typeof key === 'string' ? key.trim() : '';
    if (!/^[0-9a-f]{64}$/i.test(cleanKey)) {
      return {
        ok: false,
        reason: 'Animal model key is missing or invalid.',
      };
    }

    let animal;
    try {
      animal = await loadAnimal('black-bear', { base, key: cleanKey });
    } catch (err) {
      return {
        ok: false,
        reason: `Packed animal files could not be loaded (${err?.message || 'missing files'}).`,
      };
    }

    if (this.disposed) {
      animal.dispose();
      return { ok: false, reason: 'Scene disposed during load.' };
    }

    this.bear = animal;

    // 1. Renderer: linear HDR -> single AgX tone curve (no second roll-off!)
    const w = width || window.innerWidth || 1280;
    const h = height || window.innerHeight || 800;
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true, // ensures clean direct render-surface readback during capture
    });
    const dpr = pixelRatio ?? Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // 2. Scene & winter horizon fog (sky dome is exempt from fog!)
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#8ea4ba', 0.018);

    this.camera = new THREE.PerspectiveCamera(44, w / h, 0.025, 80);

    // 3. Physically motivated winter lighting rig:
    //    low ambient, strong warm low sun from behind-and-one-side, cool blue snow fill from below
    const hemi = new THREE.HemisphereLight('#5c86b8', '#426180', 0.22);
    this.scene.add(hemi);

    const sunDir = this.sharedUniforms.uSunDir.value;
    this.sunLight = new THREE.DirectionalLight('#ffd096', 3.45);
    this.sunLight.position.copy(sunDir).multiplyScalar(8.0).add(new THREE.Vector3(0, 1.0, 0.9));
    this.sunLight.target.position.set(0, 1.0, 1.05);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 2.0;
    this.sunLight.shadow.camera.far = 16.0;
    this.sunLight.shadow.camera.left = -1.6;
    this.sunLight.shadow.camera.right = 1.6;
    this.sunLight.shadow.camera.top = 1.6;
    this.sunLight.shadow.camera.bottom = -1.6;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.015;
    this.scene.add(this.sunLight, this.sunLight.target);

    const fillDir = this.sharedUniforms.uFillDir.value;
    this.snowFillLight = new THREE.DirectionalLight('#7eb2ea', 1.15);
    this.snowFillLight.position.copy(fillDir).multiplyScalar(5.0).add(new THREE.Vector3(0, 0.8, 1.2));
    this.snowFillLight.target.position.set(0, 1.05, 1.1);
    this.scene.add(this.snowFillLight, this.snowFillLight.target);

    const sideDir = this.sharedUniforms.uSideRimDir.value;
    this.sideRimLight = new THREE.DirectionalLight('#8ab8eb', 0.55);
    this.sideRimLight.position.copy(sideDir).multiplyScalar(5.0).add(new THREE.Vector3(0, 1.1, 1.0));
    this.sideRimLight.target.position.set(0, 1.05, 1.0);
    this.scene.add(this.sideRimLight, this.sideRimLight.target);

    // 4. Winter forest environment, blurred spruces, PMREM reflections, depth-blur snow & steam
    this.env = buildWinterForestEnvironment(this.scene, this.renderer, this.sharedUniforms);

    // 5. Mount bear root (angled subtly downward as if standing over a person lying in snow!)
    this.bearRigRoot = new THREE.Group();
    this.bearRigRoot.name = 'BearCloseRigRoot';
    // Keep neutral identity first while we measure rest-pose skinning and mount attachments
    this.bearRigRoot.add(this.bear.scene);
    this.scene.add(this.bearRigRoot);

    this.bear.scene.traverse((o) => {
      if (o.isSkinnedMesh) {
        this.bearSkinnedMesh = o;
        o.castShadow = true;
        o.receiveShadow = true;
      }
      if (o.isBone) {
        this.bones.set(o.name, o);
      }
    });

    if (!this.bearSkinnedMesh) {
      this.dispose();
      return { ok: false, reason: 'Bear model contains no SkinnedMesh.' };
    }

    // Measure exact rest-pose anatomical zones BEFORE tilting rig root or playing clips
    const analysis = analyzeBearSurface(this.bearSkinnedMesh);

    // Sample the bear's own eyelid blink deltas from `snorting` (open at 0.0s, blinked at 0.75s)
    this._calibrateRigBlinkDeltas();

    // Upgrade base material `m-bear` (low fur specular, wet pebbled nose, dark wet eyelid rims)
    enhanceBearBaseMaterial(this.bearSkinnedMesh, analysis, this.sharedUniforms);

    // Build original 32-shell bone-skinned fur on head, muzzle, ears, neck & shoulders
    this.shellFur = buildBearShellFur(this.bearSkinnedMesh, analysis, this.sharedUniforms, {
      shellCount: 32,
    });
    this.bearSkinnedMesh.parent.add(this.shellFur.mesh);

    // Mount glossy 3D iris + cornea eye assemblies directly on EyeL & EyeR bones
    const irisTex = createBearIrisTexture();
    this.disposables.push(irisTex);
    this._mountEyes(irisTex, analysis.landmarks);

    // Mount sparse tapered whiskers on Head bone
    const headBone = this.bones.get('Head');
    if (headBone) {
      this.whiskers = buildBearWhiskers(headBone, analysis.landmarks);
      this.disposables.push(...this.whiskers.disposables);
    }

    // Store neutral Jaw rest orientation so we can keep mouth softly closed & curious
    const jawBone = this.bones.get('Jaw');
    if (jawBone) {
      this.jawRestQuat.copy(jawBone.quaternion);
    }

    // Pitch the bear gently downward (+26 deg) as it leans over a person lying
    // on their back in the snow, so the player naturally looks UP past the bear's
    // fuzzy ears into the golden winter sky and out-of-focus dark spruces!
    this.bearRigRoot.rotation.x = 0.45;
    this.bearRigRoot.position.set(0.033, 0.0, 0.0);
    this.bearRigRoot.updateMatrixWorld(true);

    // Start safe good sniffing clip
    const startClip = this.bear.clips.some((c) => c.name === 'sniffing') ? 'sniffing' : GOOD_CLIPS[0];
    this.bear.play(startClip, { fade: 0, loop: true });

    // Pre-compile all shader programs (including breath steam puffs!) so worst frame never hitches!
    this.env.emitNostrilPuff(new THREE.Vector3(0, 1.0, 1.2), new THREE.Vector3(0, -1, 1), 0.5);
    this.loaded = true;
    this.pose('front');
    this.renderer.compile(this.scene, this.camera);
    this.env.resetSteam();

    return {
      ok: true,
      stats: {
        fur: this.shellFur.stats,
        clips: this.bear.clips.length,
      },
    };
  }

  _calibrateRigBlinkDeltas() {
    const lidNames = ['EyelidLU', 'EyelidLD', 'EyelidRU', 'EyelidRD'];
    if (!this.bear.clips.some((c) => c.name === 'snorting')) return;

    const tmpMixer = new THREE.AnimationMixer(this.bear.scene);
    const act = tmpMixer.clipAction(this.bear.clip('snorting'));
    act.reset().play();

    tmpMixer.setTime(0.0);
    const openMap = new Map();
    for (const name of lidNames) {
      const b = this.bones.get(name);
      if (b) openMap.set(name, b.quaternion.clone());
    }

    tmpMixer.setTime(0.75);
    for (const name of lidNames) {
      const b = this.bones.get(name);
      const qOpen = openMap.get(name);
      if (b && qOpen) {
        const delta = qOpen.clone().invert().multiply(b.quaternion);
        this.lidBlinkDeltas.set(name, delta);
      }
    }

    tmpMixer.stopAllAction();
    tmpMixer.uncacheRoot(this.bear.scene);
    this.bear.resetPose();
  }

  _mountEyes(irisTex, landmarks) {
    const configs = [
      { boneName: 'EyeL', worldCenter: landmarks.eyeLCenter },
      { boneName: 'EyeR', worldCenter: landmarks.eyeRCenter },
    ];
    for (const cfg of configs) {
      const bone = this.bones.get(cfg.boneName);
      if (!bone) continue;
      bone.updateWorldMatrix(true, false);
      const localCenter = bone.worldToLocal(cfg.worldCenter.clone());
      // Tuck 1.2 mm back along local -Y so eyelids sweep smoothly over the cornea with zero clipping!
      localCenter.y -= 0.0012;
      const asm = buildBearEyeAssembly(irisTex, this.sharedUniforms);
      asm.group.position.copy(localCenter);
      bone.add(asm.group);
      this.eyeAssemblies.push(asm);
      this.disposables.push(...asm.disposables);
    }
  }

  resize(width, height, pixelRatio) {
    if (!this.renderer || !this.camera || !width || !height) return;
    if (pixelRatio != null) {
      this.renderer.setPixelRatio(pixelRatio);
    }
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  /**
   * Configure shot framing, animation clip, pose timing, blink, or fur toggle.
   * Accepts a preset name ('front' | 'three-quarter' | 'muzzle-15cm' | 'clip')
   * or an options object `{ preset, clip, clipTime, blink, headTiltDeg, furEnabled, seedSteam }`.
   */
  pose(presetOrOptions = 'front') {
    if (!this.loaded) return;
    const opts =
      typeof presetOrOptions === 'string' ? { preset: presetOrOptions } : { ...presetOrOptions };
    const preset = opts.preset || this.currentPreset || 'front';
    this.currentPreset = preset;

    // Presets position the supine player camera in the BEAR'S TRUE HEAD BASIS
    // (headRight, headUp, snoutFwd = exact live eyeMid -> noseBase direction).
    //   cameraOffset = (rightM, upAboveNoseTipM, forwardAheadOfNoseTipM)
    //   lookOffset   = (rightM, upM, forwardM)
    if (preset === 'front') {
      this.poseState.clip = opts.clip || 'sniffing';
      this.poseState.headTiltDeg = opts.headTiltDeg ?? 9.5;
      // Head ~30 cm from eyes! Slightly higher angle shows BOTH fuzzy rounded ears cleanly above the brow!
      this.poseState.cameraOffset.set(0.0, 0.105, 0.315);
      this.poseState.lookOffset.set(0.0, 0.042, -0.01);
      this.poseState.fov = 44;
      this.poseState.focusDist = 0.32;
      this.poseState.swayAmp = 0.22;
      this.poseState.manualBlink = opts.blink ?? 0.0;
      this.poseState.breathEnabled = true;
    } else if (preset === 'three-quarter') {
      this.poseState.clip = opts.clip || 'sniffing';
      this.poseState.headTiltDeg = opts.headTiltDeg ?? 7.5;
      // 3/4 portrait ~36 deg off snout axis: fuzzy ears, snow-dusted black fur, wet nose & sky reflection!
      this.poseState.cameraOffset.set(-0.245, 0.095, 0.295);
      this.poseState.lookOffset.set(0.015, 0.036, -0.025);
      this.poseState.fov = 43;
      this.poseState.focusDist = 0.34;
      this.poseState.swayAmp = 0.2;
      this.poseState.manualBlink = opts.blink ?? 0.0;
      this.poseState.breathEnabled = true;
    } else if (preset === 'muzzle-15cm') {
      this.poseState.clip = opts.clip || 'sniffing';
      this.poseState.headTiltDeg = opts.headTiltDeg ?? 5.5;
      // Intimate macro: wet pebbled leather nose 15 cm from the eyes, BOTH dark eyes & fuzzy ears peeking over!
      this.poseState.cameraOffset.set(0.006, 0.068, 0.144);
      this.poseState.lookOffset.set(0.0, 0.032, 0.042);
      this.poseState.fov = 48;
      this.poseState.focusDist = 0.15;
      this.poseState.swayAmp = 0.12;
      this.poseState.manualBlink = opts.blink ?? 0.0;
      this.poseState.breathEnabled = true;
    } else if (preset === 'clip') {
      this.poseState.clip = opts.clip || 'sniffing-x-5';
      this.poseState.headTiltDeg = opts.headTiltDeg ?? 8.5;
      this.poseState.cameraOffset.set(0.0, 0.100, 0.320);
      this.poseState.lookOffset.set(0.0, 0.040, -0.01);
      this.poseState.fov = 44;
      this.poseState.focusDist = 0.31;
      this.poseState.swayAmp = 1.0;
      this.poseState.manualBlink = null; // automatic natural blinks on simulation clock!
      this.poseState.breathEnabled = true;
    }

    if (opts.furEnabled !== undefined) {
      this.poseState.furEnabled = Boolean(opts.furEnabled);
      if (this.shellFur) {
        this.shellFur.mesh.visible = this.poseState.furEnabled;
      }
    }

    // Play requested safe clip cleanly from t=0 when resetClock is set!
    const requestedClip = this.poseState.clip;
    if (this.bear.clips.some((c) => c.name === requestedClip)) {
      if (opts.resetClock && this.bear.current === requestedClip) {
        // Switch through idle-breathing with fade:0 to guarantee phase restarts at t=0
        const alt = requestedClip === 'idle-breathing' ? 'sniffing' : 'idle-breathing';
        if (this.bear.clips.some((c) => c.name === alt)) {
          this.bear.play(alt, { fade: 0, loop: true });
        }
      }
      this.bear.play(requestedClip, { fade: 0, loop: true });
    }

    this.camera.fov = this.poseState.fov;
    this.camera.updateProjectionMatrix();

    if (opts.resetClock) {
      this.time = 0;
      this._steamCooldown = 0;
      this.env.resetSteam();
    }

    // Advance immediately to exact pose time if requested (great for repeatable stills!)
    if (typeof opts.clipTime === 'number' && opts.clipTime >= 0) {
      const steps = Math.max(1, Math.round(opts.clipTime * 60));
      const stepDt = opts.clipTime / steps;
      for (let i = 0; i < steps; i += 1) {
        this._stepSimulation(stepDt, false);
      }
    } else {
      this._stepSimulation(1 / 60, false);
    }

    // Seed visible backlit breath steam curls drifting cleanly beside the nostrils for static stills
    if (opts.seedSteam) {
      this.env.resetSteam();
      for (let s = 0; s < 16; s += 1) {
        if (s % 3 === 0) {
          this._emitPairBreathPuffs(1.05);
        }
        this._stepSimulation(1 / 42, false);
      }
    }

    this.renderer.render(this.scene, this.camera);
  }

  _computeAutoBlink(t) {
    // Two natural unhurried blinks across an 8-second sequence:
    //   1) Full curious blink centered at t = 3.15 s
    //   2) Gentle second blink centered at t = 6.65 s
    const cycleT = t % 8.0;
    const evalBlink = (center, dur) => {
      const d = cycleT - center;
      if (d < -dur * 0.42 || d > dur * 0.58) return 0;
      if (d < 0) {
        const u = 1 + d / (dur * 0.42);
        return u * u * (3 - 2 * u);
      }
      if (d < dur * 0.14) return 1.0;
      const u = 1 - (d - dur * 0.14) / (dur * 0.44);
      return u > 0 ? u * u * (3 - 2 * u) : 0;
    };
    return Math.max(evalBlink(3.15, 0.34), evalBlink(6.65, 0.32) * 0.94);
  }

  _emitPairBreathPuffs(intensity = 1.0) {
    const noseL = this.bones.get('NoseL');
    const noseR = this.bones.get('NoseR');
    const head = this.bones.get('Head');
    if (!noseL || !noseR || !head) return;

    this.bear.scene.updateMatrixWorld(true);
    const pL = noseL.getWorldPosition(this._tmpA);
    const pR = noseR.getWorldPosition(this._tmpB);

    // Exhaled vapor streams gently outward & slightly downward from both nostrils so it
    // glows golden beside the cheeks and NEVER obscures the bear's curious eyes!
    const dirL = new THREE.Vector3(0.76, -0.36, 0.54).normalize();
    const dirR = new THREE.Vector3(-0.76, -0.36, 0.54).normalize();

    this.env.emitNostrilPuff(pL.clone().add(new THREE.Vector3(0.018, -0.016, 0.022)), dirL, intensity);
    this.env.emitNostrilPuff(pR.clone().add(new THREE.Vector3(-0.018, -0.016, 0.022)), dirR, intensity);
  }

  _restoreSavedBoneQuats() {
    for (const [name, q] of this._savedBoneQuats.entries()) {
      const b = this.bones.get(name);
      if (b) b.quaternion.copy(q);
    }
    this._savedBoneQuats.clear();
  }

  _saveAndRotateBone(name, axis, angleRad) {
    const b = this.bones.get(name);
    if (!b) return;
    if (!this._savedBoneQuats.has(name)) {
      this._savedBoneQuats.set(name, b.quaternion.clone());
    }
    this._tmpQ.setFromAxisAngle(axis, angleRad);
    b.quaternion.multiply(this._tmpQ);
  }

  _stepSimulation(dt, renderAfter = true) {
    // Always restore pre-override quaternions FIRST so procedural layers NEVER accumulate!
    this._restoreSavedBoneQuats();

    this.time += dt;
    this.sharedUniforms.uTime.value = this.time;

    // 1. Advance the real rigged bear animation clip
    this.bear.update(dt);

    // 2. Apply curious, non-monster procedural pose adjustments cleanly on top of the clip
    // Subtle inquisitive sideways head tilt around snout axis (+Y in Head bone space):
    const curiousWave = Math.sin(this.time * 0.95) * 0.032 * this.poseState.swayAmp;
    const tiltRad = THREE.MathUtils.degToRad(this.poseState.headTiltDeg) + curiousWave;
    this._saveAndRotateBone('Head', this._axisY, tiltRad);

    // Softly close the tiny 3mm jaw gap in sniffing so ZERO teeth peek out (curious, never scary!)
    this._saveAndRotateBone('Jaw', this._axisX, -0.055);

    // Perked inquisitive ears with occasional subtle curious ear twitch
    const earTwitch = Math.pow(Math.max(0, Math.sin(this.time * 1.45 - 0.8)), 16) * 0.07;
    this._saveAndRotateBone('EarL1', this._axisZ, -0.05 - earTwitch);
    this._saveAndRotateBone('EarR1', this._axisZ, 0.05 + earTwitch * 0.4);

    // Smooth full anatomical eyelid blink on measured local-Z lid axes!
    const blinkAmt =
      this.poseState.manualBlink !== null
        ? this.poseState.manualBlink
        : this._computeAutoBlink(this.time);
    this.sharedUniforms.uBlinkMask.value = 1.0 - Math.min(1.0, Math.max(0.0, (blinkAmt - 0.25) / 0.55));
    // Hide glossy eye spheres completely during peak shut-lid hold so lids read 100% cleanly shut
    const eyeVisible = blinkAmt < 0.88;
    for (const asm of this.eyeAssemblies) {
      asm.group.visible = eyeVisible;
    }
    if (blinkAmt > 0.001) {
      this._saveAndRotateBone('EyelidLU', this._axisZ, 1.72 * blinkAmt);
      this._saveAndRotateBone('EyelidLD', this._axisZ, 1.44 * blinkAmt);
      this._saveAndRotateBone('EyelidRU', this._axisZ, -1.72 * blinkAmt);
      this._saveAndRotateBone('EyelidRD', this._axisZ, -1.44 * blinkAmt);
    }

    this.bear.scene.updateMatrixWorld(true);

    // 3. Compute exact TRUE live bear HEAD BASIS (zero allocations per frame!)
    const noseBone = this.bones.get('Nose');
    const eyeLBone = this.bones.get('EyeL');
    const eyeRBone = this.bones.get('EyeR');

    const noseBase = noseBone ? noseBone.getWorldPosition(this._tmpA) : this._tmpA.set(0, 0.95, 1.18);
    const eyeLPos = eyeLBone ? eyeLBone.getWorldPosition(this._tmpD) : this._tmpD.set(0.07, 1.07, 1.05);
    const eyeRPos = eyeRBone ? eyeRBone.getWorldPosition(this._tmpE) : this._tmpE.set(-0.07, 1.07, 1.05);
    const eyeMid = this._tmpB.copy(eyeLPos).add(eyeRPos).multiplyScalar(0.5);

    const snoutFwd = this._tmpF.subVectors(noseBase, eyeMid).normalize();
    const bearLeft = this._tmpG.subVectors(eyeLPos, eyeRPos).normalize();
    const headUp = this._tmpH.crossVectors(snoutFwd, bearLeft).normalize();
    const headRight = this._tmpG.crossVectors(headUp, snoutFwd).normalize();

    const noseTip = this._tmpC.copy(noseBase).addScaledVector(snoutFwd, 0.042);

    // Gentle bear lean-in during the 8 s clip (33 cm -> 27 cm -> 33 cm)
    const leanIn = this.currentPreset === 'clip' ? Math.sin(this.time * 0.72) * 0.032 : 0;
    const breathMicroY = Math.sin(this.time * 1.6) * 0.0025 * this.poseState.swayAmp;

    const off = this.poseState.cameraOffset;
    this.camera.position
      .copy(noseTip)
      .addScaledVector(headRight, off.x)
      .addScaledVector(headUp, off.y + breathMicroY)
      .addScaledVector(snoutFwd, off.z - leanIn);

    const lookOff = this.poseState.lookOffset;
    const lookTarget = this._tmpD
      .copy(eyeMid)
      .lerp(noseTip, 0.42)
      .addScaledVector(headRight, lookOff.x)
      .addScaledVector(headUp, lookOff.y)
      .addScaledVector(snoutFwd, lookOff.z);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(lookTarget);

    this.lastMetrics = {
      noseDistanceCm: Math.round(this.camera.position.distanceTo(noseTip) * 1000) / 10,
      eyeDistanceCm: Math.round(this.camera.position.distanceTo(eyeMid) * 1000) / 10,
      snoutFwdY: Math.round(snoutFwd.y * 100) / 100,
      blinkAmount: Math.round(blinkAmt * 1000) / 1000,
      preset: this.currentPreset,
      furEnabled: this.poseState.furEnabled,
    };

    // 4. Rhythmic sunlit breath steam exhales from both nostrils
    if (this.poseState.breathEnabled) {
      this._steamCooldown = Math.max(0, this._steamCooldown - dt);
      const exhaleCycle = (this.time + 0.5) % 2.4;
      const inExhale = exhaleCycle < 0.75;
      if (inExhale && this._steamCooldown <= 0) {
        const pulse = Math.sin((exhaleCycle / 0.75) * Math.PI);
        this._emitPairBreathPuffs(0.65 + 0.55 * pulse);
        this._steamCooldown = 0.085;
      }
    }

    // 5. Update depth-blurred falling snow & sunlit breath plumes
    this.renderer.getDrawingBufferSize(this._tmpDrawSize);
    this.env.update(dt, this.time, this.camera, this.poseState.focusDist, this._tmpDrawSize.y || 1080);

    if (renderAfter) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  /**
   * Advance the simulation by `dtSec` and render one frame.
   */
  update(dtSec = 1 / 60) {
    if (!this.loaded || this.disposed) return;
    const dt = Math.min(Math.max(dtSec, 0.001), 0.1);
    this._stepSimulation(dt, true);
  }

  /**
   * Deterministic fixed-step render helper for capture mode (one clock!).
   */
  stepFixed(dtSec) {
    if (!this.loaded || this.disposed) return;
    this._stepSimulation(dtSec, true);
  }

  getDebugInfo() {
    const drawSize = this.renderer
      ? this.renderer.getDrawingBufferSize(new THREE.Vector2())
      : new THREE.Vector2(0, 0);
    return {
      loaded: this.loaded,
      preset: this.currentPreset,
      time: Math.round(this.time * 1000) / 1000,
      drawingBuffer: { width: drawSize.x, height: drawSize.y },
      furStats: this.shellFur?.stats || null,
      metrics: this.lastMetrics || null,
      drawCalls: this.renderer?.info?.render?.calls ?? 0,
      triangles: this.renderer?.info?.render?.triangles ?? 0,
    };
  }

  /**
   * Measure genuine 1920x1080 GPU+CPU render cost into a full 1920x1080 4x-MSAA
   * render target with gl.finish() per frame so macOS sleeping-display swapchain
   * throttling never distorts the true frame-rate measurement.
   */
  benchmarkOffscreen1080p(frameCount = 120) {
    if (!this.loaded || !this.renderer) return null;
    const gl = this.renderer.getContext();
    const rt = new THREE.WebGLRenderTarget(1920, 1080, {
      samples: 4,
      type: THREE.UnsignedByteType,
    });
    const prevTarget = this.renderer.getRenderTarget();
    const prevAspect = this.camera.aspect;
    this.camera.aspect = 1920 / 1080;
    this.camera.updateProjectionMatrix();

    // Warm up target & pipelines
    this.renderer.setRenderTarget(rt);
    for (let i = 0; i < 12; i += 1) {
      this._stepSimulation(1 / 60, false);
      this.renderer.render(this.scene, this.camera);
      gl.finish();
    }

    const times = [];
    for (let i = 0; i < frameCount; i += 1) {
      const t0 = performance.now();
      this._stepSimulation(1 / 60, false);
      this.renderer.render(this.scene, this.camera);
      gl.finish();
      times.push(performance.now() - t0);
    }

    this.renderer.setRenderTarget(prevTarget);
    this.camera.aspect = prevAspect;
    this.camera.updateProjectionMatrix();
    rt.dispose();

    const sum = times.reduce((a, b) => a + b, 0);
    const meanMs = sum / times.length;
    const sorted = [...times].sort((a, b) => a - b);
    const p99Ms = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.99))];
    const worstMs = sorted[sorted.length - 1];
    return {
      frames: times.length,
      resolution: '1920x1080 (4x MSAA)',
      avgFps: Math.round((1000 / meanMs) * 10) / 10,
      meanFrameMs: Math.round(meanMs * 100) / 100,
      p99FrameMs: Math.round(p99Ms * 100) / 100,
      worstFrameMs: Math.round(worstMs * 100) / 100,
      top5Ms: sorted.slice(-5).map((v) => Math.round(v * 100) / 100),
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.loaded = false;

    if (this.shellFur) {
      this.shellFur.mesh.removeFromParent();
      this.shellFur.geometry.dispose();
      this.shellFur.material.dispose();
      this.shellFur.texture?.dispose();
      this.shellFur = null;
    }
    if (this.env) {
      this.env.dispose();
      this.env = null;
    }
    for (const d of this.disposables) {
      d?.dispose?.();
    }
    this.disposables = [];
    if (this.bear) {
      this.bear.dispose();
      this.bear = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
  }
}
