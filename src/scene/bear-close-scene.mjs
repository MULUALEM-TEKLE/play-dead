/**
 * Realistic brown bear close-up scene for Play Dead (`--scene bear-close`).
 *
 * Exposes one clean scene interface:
 *   - load(options)
 *   - pose(presetOrOptions)
 *   - update(dtSec)
 *   - stepFixed(dtSec)
 *   - dispose()
 *
 * Loads our own local brown bear (`assets/own/bear.glb`) and resolves all
 * joints, coat meshes, fur masks, clips, and facial controls through the single
 * table in `bear-rig-table.mjs`.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { resolveBearRig } from './bear-rig-table.mjs';
import {
  analyzeBearSurface,
  buildBearStrands,
} from './shell-fur.mjs';
import { enhanceBearBaseMaterial, noseTexture } from './bear-skin.mjs';
import { createPlace, DEFAULT_PLACE } from './place.mjs';

const gltfLoader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

function capTextureResolution(tex, maxDim, isColor) {
  if (!tex || !tex.image) return tex;
  const img = tex.image;
  const w = img.width || img.naturalWidth || 0;
  const h = img.height || img.naturalHeight || 0;
  if (!w || !h || (w <= maxDim && h <= maxDim)) {
    tex.anisotropy = 8;
    return tex;
  }
  const scale = maxDim / Math.max(w, h);
  const nw = Math.max(2, Math.round(w * scale));
  const nh = Math.max(2, Math.round(h * scale));
  const canvas = document.createElement('canvas');
  canvas.width = nw;
  canvas.height = nh;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, nw, nh);

  const next = new THREE.CanvasTexture(canvas);
  next.flipY = tex.flipY;
  next.wrapS = tex.wrapS;
  next.wrapT = tex.wrapT;
  next.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  next.minFilter = THREE.LinearMipmapLinearFilter;
  next.magFilter = THREE.LinearFilter;
  next.generateMipmaps = true;
  next.anisotropy = 8;
  next.needsUpdate = true;
  tex.dispose();
  return next;
}

// Skinned-aware cornea vertex shader: works identically on real skinned Corneas
// (`game/bear.glb`) and non-skinned fallback cornea domes (`meshy-brown-raw`)!
const CORNEA_VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>

varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec3 objectNormal = normal;
  vec3 transformed = position;

  // Tuck the outer cornea rim ~0.75 mm cleanly behind the eyelids while keeping
  // the central optical dome proud of the pupil & iris!
  float rimTuck = (1.0 - smoothstep(0.25, 0.75, normal.z)) * 0.00085;
  transformed -= normal * rimTuck;

  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <skinning_vertex>

  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const CORNEA_FRAGMENT = /* glsl */ `
uniform samplerCube uWinter;
uniform float uBlinkMask;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 R = reflect(-V, N);
  // The same clearing that surrounds the player. A little snow bounce below
  // the treeline, with most of the reflected light coming from open sky.
  vec3 reflected = textureCube(uWinter, R, 0.42).rgb;
  float sky = smoothstep(-0.05, 0.26, R.y);
  float front = smoothstep(0.50, 0.94, dot(V, N));
  float window = smoothstep(-0.24, 0.63, R.z);
  float light = mix(0.17, 0.66, sky) * (0.35 + 0.65 * window);
  // The lower crescent catches the open strip of snow beneath the trees.
  float snow = smoothstep(-0.7,-0.16,R.y)*(1. - smoothstep(-0.15,0.0,R.y));
  float veil = (0.12 + 0.37 * sky + 0.23*snow) * front * uBlinkMask;
  veil *= 0.32 + 1.02 * smoothstep(-0.1,0.44,R.x);
  gl_FragColor = vec4(reflected * light, veil);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function buildCorneaDome(radius, sharedUniforms) {
  const geo = new THREE.SphereGeometry(radius, 28, 22);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const z = pos.getZ(i);
    if (z > radius * 0.25) {
      pos.setZ(i, z + (z - radius * 0.25) * 0.14);
    }
  }
  geo.computeVertexNormals();

  const mat = new THREE.ShaderMaterial({
    vertexShader: CORNEA_VERTEX,
    fragmentShader: CORNEA_FRAGMENT,
    uniforms: {
      uWinter: sharedUniforms.uWinter,
      uBlinkMask: sharedUniforms.uBlinkMask,
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 4;
  return { mesh, disposables: [geo, mat] };
}

function buildBearWhiskers(headBone, landmarks) {
  const group = new THREE.Group();
  group.name = 'BearWhiskers';
  const disposables = [];

  const whiskerMat = new THREE.MeshStandardMaterial({
    color: '#2b2017',
    roughness: 0.46,
    metalness: 0.0,
    emissive: '#2c1e12',
    emissiveIntensity: 0.08,
  });
  const frostWhiskerMat = new THREE.MeshStandardMaterial({
    color: '#a8a29a',
    roughness: 0.52,
    metalness: 0.0,
    emissive: '#30363e',
    emissiveIntensity: 0.08,
  });
  for (const mat of [whiskerMat, frostWhiskerMat]) {
    mat.transparent = true;
    mat.depthWrite = false;
    mat.opacity = 0.62;
  }
  disposables.push(whiskerMat, frostWhiskerMat);

  headBone.updateWorldMatrix(true, false);
  const invHead = headBone.matrixWorld.clone().invert();
  const nose = landmarks.noseTipCenter;
  const left = landmarks.liveLeft;
  const fwd = landmarks.horizFwd;
  const up = new THREE.Vector3(0, 1, 0);

  let seed = 8841;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const addStrand = (rootWorld, tipWorld, bendWorld, rRoot, frosted) => {
    const p0 = rootWorld.clone().applyMatrix4(invHead);
    const p2 = tipWorld.clone().applyMatrix4(invHead);
    const p1 = p0.clone().lerp(p2, 0.52).add(bendWorld.clone().transformDirection(invHead).multiplyScalar(0.009));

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

  for (const side of [-1, 1]) {
    for (let row = 0; row < 2; row += 1) {
      for (let col = 0; col < 4; col += 1) {
        const fwdOff = -0.028 - col * 0.015 + (rand() - 0.5) * 0.004;
        const upOff = -0.022 - row * 0.010 + (rand() - 0.5) * 0.004;
        const sideOff = side * (0.042 + col * 0.007 + row * 0.003);
        const len = 0.026 + col * 0.006 + rand() * 0.009;

        const rootW = nose
          .clone()
          .addScaledVector(left, sideOff)
          .addScaledVector(up, upOff)
          .addScaledVector(fwd, fwdOff);
        const tipW = rootW
          .clone()
          .addScaledVector(left, side * len * (0.78 + rand() * 0.16))
          .addScaledVector(up, -len * (0.40 + row * 0.15 + rand() * 0.14))
          .addScaledVector(fwd, len * (0.04 - col * 0.12));
        const bendW = left
          .clone()
          .multiplyScalar(side * 0.25)
          .addScaledVector(up, 0.20)
          .addScaledVector(fwd, 0.35)
          .normalize();
        addStrand(rootW, tipW, bendW, 0.00026, rand() > 0.72);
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

    this.gltf = null;
    this.rig = null;
    this.headAnalysis = null;
    this.mixer = null;
    this.activeAction = null;
    this.clipActions = {};
    this._clipPhaseTag = 'sniff';
    this.bearRigRoot = null;
    this.bearSkinnedMesh = null;
    this.coats = [];
    this.env = null;
    this.corneaOverlays = [];
    this.whiskers = null;
    this.disposables = [];

    this.loaded = false;
    this.disposed = false;
    this.time = 0;

    this.currentPreset = 'front';
    this.poseState = {
      clip: 'sniff',
      manualBlink: null,
      headTiltDeg: 9.5,
      headPitchDownDeg: 14.0,
      furEnabled: true,
      cameraOffset: new THREE.Vector3(0, 0.075, 0.295),
      lookOffset: new THREE.Vector3(0, 0.022, -0.02),
      fov: 44,
      focusDist: 0.30,
      swayAmp: 1.0,
      breathEnabled: true,
    };

    // Low golden winter sun from behind and one side (+X, +Y, -Z) so the brown-bear
    // fur halo blazes warm amber-gold while cool icy-blue snow fill wraps the face!
    this.sharedUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.310, 0.48, -0.82).normalize() },
      uSunColor: { value: new THREE.Color('#ffbc67').multiplyScalar(3.4) },
      uFillDir: { value: new THREE.Vector3(-0.28, -0.56, 0.78).normalize() },
      uFillColor: { value: new THREE.Color('#d0e0f3').multiplyScalar(1.30) },
      uSideRimDir: { value: new THREE.Vector3(-0.84, 0.36, -0.40).normalize() },
      uBlinkMask: { value: 1.0 },
    };

    this._restBoneQuats = new Map();
    this._restBonePos = new Map();
    this._leanInEndPose = null;
    this._sniffBasePose = null;
    this._sniffOverlaySet = new Set();
    this._tmpSniffDelta = new Map();
    this._steamCooldown = 0;
    this._tmpA = new THREE.Vector3();
    this._tmpB = new THREE.Vector3();
    this._tmpC = new THREE.Vector3();
    this._tmpD = new THREE.Vector3();
    this._tmpE = new THREE.Vector3();
    this._tmpF = new THREE.Vector3();
    this._tmpG = new THREE.Vector3();
    this._tmpH = new THREE.Vector3();
    this._tmpI = new THREE.Vector3();
    this._tmpJ = new THREE.Vector3();
    this._tmpK = new THREE.Vector3();
    this._tmpL = new THREE.Vector3();
    this._tmpDrawSize = new THREE.Vector2();
    this._tmpQ = new THREE.Quaternion();
    this._tmpM = new THREE.Matrix4();
    this._axisTilt = new THREE.Vector3(0, 0, 1);
    this._axisPitch = new THREE.Vector3(1, 0, 0);
    this._axisYaw = new THREE.Vector3(0, 1, 0);
    this._axisLid = new THREE.Vector3(1, 0, 0);
    this._axisJaw = new THREE.Vector3(1, 0, 0);
    this._axisEarYaw = new THREE.Vector3(0, 1, 0);
    this._axisEarFold = new THREE.Vector3(0, 0, 1);
  }

  async load({ url = '/assets/own/bear.glb', width, height, pixelRatio } = {}) {
    if (this.disposed) return { ok: false, reason: 'Scene disposed.' };

    let gltf;
    try {
      gltf = await gltfLoader.loadAsync(url);
    } catch (err) {
      return {
        ok: false,
        reason: `assets/own/bear.glb could not be loaded (${err?.message || 'missing file'}).`,
      };
    }

    if (this.disposed) {
      this._disposeGltf(gltf);
      return { ok: false, reason: 'Scene disposed during load.' };
    }

    this.gltf = gltf;
    this.rig = resolveBearRig(gltf);
    this.bearSkinnedMesh = this.rig.headCoatMesh;

    if (!this.bearSkinnedMesh) {
      this.dispose();
      return { ok: false, reason: 'Bear model contains no SkinnedMesh.' };
    }

    const ctrl = this.rig.profile.controls;
    this._axisTilt.set(...ctrl.headTiltAxis).normalize();
    this._axisPitch.set(...ctrl.headPitchAxis).normalize();
    this._axisYaw.set(...ctrl.headYawAxis).normalize();
    this._axisLid.set(...ctrl.lidCloseAxis).normalize();
    this._axisJaw.set(...ctrl.jawOpenAxis).normalize();
    this._axisEarYaw.set(...ctrl.earYawAxis).normalize();
    this._axisEarFold.set(...ctrl.earFoldAxis).normalize();

    const hideMats = new Set((this.rig.profile.hideSubMaterials || []).map((n) => n.toLowerCase()));

    gltf.scene.traverse((o) => {
      if (o.isMesh) {
        o.frustumCulled = false;
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        // Hide static painted Catchlight sub-mesh when live optical cornea handles reflections
        if (mats.length === 1 && mats[0]?.name && hideMats.has(mats[0].name.toLowerCase())) {
          o.visible = false;
        }
        const isCornea = this.rig.corneaMeshes.includes(o);
        o.castShadow = !isCornea;
        o.receiveShadow = !isCornea;
        for (const m of mats) {
          if (!m) continue;
          if (m.name === 'Mouth') {
            m.roughness = 1;
            m.envMapIntensity = 0;
            m.color.setScalar(0.1);
          }
          if (m.map) m.map = capTextureResolution(m.map, 4096, true);
          if (m.normalMap) m.normalMap = capTextureResolution(m.normalMap, 2048, false);
          if (m.roughnessMap) m.roughnessMap = capTextureResolution(m.roughnessMap, 2048, false);
          if (m.metalnessMap && m.metalnessMap !== m.roughnessMap) {
            m.metalnessMap = capTextureResolution(m.metalnessMap, 2048, false);
          }
        }
      }
      if (o.isBone) {
        this._restBoneQuats.set(o.name, o.quaternion.clone());
        this._restBonePos.set(o.name, o.position.clone());
      }
    });

    // 1. Renderer: linear HDR -> single AgX tone curve
    const w = width || window.innerWidth || 1280;
    const h = height || window.innerHeight || 800;
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    const dpr = pixelRatio ?? Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.20;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    // 2. Scene & winter horizon fog
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2('#8ea4ba', 0.018);
    this.camera = new THREE.PerspectiveCamera(44, w / h, 0.02, 80);

    // 3. Winter lighting rig: low golden back-side sun + cool blue snow bounce fill + sky rim
    const hemi = new THREE.HemisphereLight('#6a92c4', '#56789c', 0.34);
    this.scene.add(hemi);

    const sunDir = this.sharedUniforms.uSunDir.value;
    this.sunLight = new THREE.DirectionalLight('#ffd296', 3.25);
    this.sunLight.position.copy(sunDir).multiplyScalar(8.0).add(new THREE.Vector3(0, 0.5, 0.85));
    this.sunLight.target.position.set(0, 0.45, 0.85);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(512, 512);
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
    this.snowFillLight = new THREE.DirectionalLight('#8ec2f4', 1.48);
    this.snowFillLight.position.copy(fillDir).multiplyScalar(5.0).add(new THREE.Vector3(0, 0.3, 1.1));
    this.snowFillLight.target.position.set(0, 0.45, 0.85);
    this.scene.add(this.snowFillLight, this.snowFillLight.target);

    const sideDir = this.sharedUniforms.uSideRimDir.value;
    this.sideRimLight = new THREE.DirectionalLight('#8ec0ee', 0.68);
    this.sideRimLight.position.copy(sideDir).multiplyScalar(5.0).add(new THREE.Vector3(0, 0.55, 0.85));
    this.sideRimLight.target.position.set(0, 0.45, 0.85);
    this.scene.add(this.sideRimLight, this.sideRimLight.target);

    // Winter forest, sky reflections, falling snow and breath
    this.env = createPlace(this.placeName || DEFAULT_PLACE, this.scene, this.renderer, this.sharedUniforms);
    this.sharedUniforms.uWinter = { value: this.env.reflection };
    this.sharedUniforms.uPores = { value: noseTexture() };
    this.sharedUniforms.uSkull = { value: new THREE.Matrix3() };
    this.disposables.push(this.sharedUniforms.uPores.value);

    // 5. Mount bear at neutral identity first so rest-pose surface analysis is exact
    this.bearRigRoot = new THREE.Group();
    this.bearRigRoot.name = 'BearCloseRigRoot';
    this.bearRigRoot.add(gltf.scene);
    this.scene.add(this.bearRigRoot);
    this.bearRigRoot.updateMatrixWorld(true);

    // Build strands & base surface upgrades across every coat mesh listed in BEAR_RIG_TABLE
    for (let idx = 0; idx < this.rig.coatEntries.length; idx += 1) {
      const { mesh, spec } = this.rig.coatEntries[idx];
      const isHeadMesh = idx === 0;
      const analysis = analyzeBearSurface(mesh, this.rig, {
        maxLengthM: spec.maxLengthM,
        zMinFilter: spec.zMinFilter,
        isHeadMesh,
      });
      if (isHeadMesh) {
        this.headAnalysis = analysis;
      }
      enhanceBearBaseMaterial(mesh, analysis, this.sharedUniforms, {
        face: isHeadMesh && analysis.hasAuthoredMask,
      });
      const fur = buildBearStrands(mesh, analysis, this.sharedUniforms, {
        isHeadMesh,
      });
      mesh.parent.add(fur.mesh);
      this.coats.push(fur);
    }

    // Upgrade real eyes/lids/corneas (or mount fallback cornea domes on painted-eye models)
    this._setupEyesAndCorneas();

    // Mount sparse tapered whiskers on Head bone
    if (this.rig.bones.head && this.headAnalysis) {
      this.whiskers = buildBearWhiskers(this.rig.bones.head, this.headAnalysis.landmarks);
      this.disposables.push(...this.whiskers.disposables);
    }

    // Gently position & lean the bear forward over the supine player lying in snow
    const prof = this.rig.profile;
    this.bearRigRoot.rotation.set(prof.leanPitchRad, prof.rootYawFixRad, 0);
    this.bearRigRoot.position.set(...prof.rootOffset);
    this.bearRigRoot.updateMatrixWorld(true);

    // Setup animation mixer & sample held end of `lean-in` + `sniff` baseline if embedded clips exist
    if (this.rig.capabilities.hasClips) {
      this._sniffOverlaySet = new Set(this.rig.profile.sniffOverlayBones || []);
      const tmpMixer = new THREE.AnimationMixer(gltf.scene);
      if (this.rig.clips.leanIn) {
        this._restoreRestBones();
        const act = tmpMixer.clipAction(this.rig.clips.leanIn);
        act.reset().setLoop(THREE.LoopOnce, 1).play();
        act.clampWhenFinished = true;
        tmpMixer.setTime(this.rig.clips.leanIn.duration);
        this._leanInEndPose = new Map();
        for (const [name, b] of this.rig.boneMap.entries()) {
          this._leanInEndPose.set(name, { pos: b.position.clone(), quat: b.quaternion.clone() });
        }
        act.stop();
      }
      if (this.rig.clips.sniff) {
        this._restoreRestBones();
        const act = tmpMixer.clipAction(this.rig.clips.sniff);
        act.reset().play();
        tmpMixer.setTime(0);
        this._sniffBasePose = new Map();
        for (const name of this._sniffOverlaySet) {
          const b = this.rig.boneMap.get(name);
          if (b) {
            this._sniffBasePose.set(name, {
              pos: b.position.clone(),
              invQuat: b.quaternion.clone().invert(),
            });
            this._tmpSniffDelta.set(name, { dp: new THREE.Vector3(), dq: new THREE.Quaternion() });
          }
        }
        act.stop();
      }
      tmpMixer.stopAllAction();
      tmpMixer.uncacheRoot(gltf.scene);
      this._restoreRestBones();

      this.mixer = new THREE.AnimationMixer(gltf.scene);
      for (const key of ['sniff', 'look', 'breathe', 'idle']) {
        const c = this.rig.clips[key];
        if (c) {
          const act = this.mixer.clipAction(c);
          act.setLoop(THREE.LoopRepeat, Infinity);
          this.clipActions[key] = act;
        }
      }
      const startAct = this.clipActions.sniff || this.clipActions.breathe || this.clipActions.idle;
      if (startAct) {
        this.activeAction = startAct;
        this._clipPhaseTag = 'sniff';
        startAct.reset().play();
      }
    }

    // Pre-compile all shader programs (including breath steam) to eliminate worst-frame hitches
    this.env.emitNostrilPuff(new THREE.Vector3(0, 0.9, 0.8), new THREE.Vector3(0, -1, 1), 0.5);
    this.loaded = true;
    this.pose('front');
    this.renderer.compile(this.scene, this.camera);
    this.env.resetSteam();

    return {
      ok: true,
      stats: {
        rigId: this.rig.profile.id,
        capabilities: this.rig.capabilities,
        fur: this._getAggregatedFurStats(),
        clips: this.rig.animations.length,
      },
    };
  }

  _getAggregatedFurStats() {
    let baseTriangles = 0;
    let totalTriangles = 0;
    const coats = [];
    for (const f of this.coats) {
      baseTriangles += f.stats.baseTriangles;
      totalTriangles += f.stats.totalTriangles;
      coats.push(f.stats);
    }
    return {
      coatCount: this.coats.length,
      baseTriangles,
      totalTriangles,
      authoredMask: Boolean(this.headAnalysis?.hasAuthoredMask),
      coats,
    };
  }

  _setupEyesAndCorneas() {
    for (const { material } of this.rig.lidMeshes) {
      // The lids already carry a textured, feathered extension of the coat.
      // Preserve its colour and the vertex-painted lash line.
      enhanceBearBaseMaterial({ material }, null, this.sharedUniforms, { lid: true });
    }

    // Only the transparent cornea should reflect the sky. Keep the globe
    // in socket shadow and let the authored radial iris colours show through.
    for (const mesh of this.rig.eyeMeshes) {
      const { name } = mesh.material;
      if (name !== 'Iris' && name !== 'Pupil') continue;
      mesh.material.dispose();
      mesh.material = new THREE.MeshBasicMaterial({
        name,
        vertexColors: name === 'Iris',
        color: name === 'Iris' ? new THREE.Color(0.26, 0.24, 0.21) : new THREE.Color(0.002, 0.0015, 0.001),
      });
      if (name === 'Iris') {
        mesh.material.onBeforeCompile = shader => {
          shader.vertexShader = 'varying vec2 disc;\n' + shader.vertexShader.replace(
            '#include <begin_vertex>',
            `#include <begin_vertex>
             disc = normal.xy - normal.z * vec2(0.065 * sign(position.x), -0.087);`,
          );
          shader.fragmentShader = 'varying vec2 disc;\n' + shader.fragmentShader.replace(
            '#include <color_fragment>',
            `#include <color_fragment>
             float r = length(disc);
             float a = atan(disc.y,disc.x);
             float fiber = sin(a*81.+2.*sin(a*11.)+r)*cos(a*33.-2.*r);
             float shade = 1. - smoothstep(0.01,0.42,disc.y)*0.75;
             diffuseColor.rgb *= (1. + 0.33*fiber + 0.10*sin(a*48.))*shade;
             diffuseColor.rgb *= 0.51 + 0.49*smoothstep(0.36,0.44,r);`,
          );
        };
      }
    }

    if (this.rig.corneaMeshes.length > 0) {
      const corneaMat = new THREE.ShaderMaterial({
        vertexShader: CORNEA_VERTEX,
        fragmentShader: CORNEA_FRAGMENT,
        uniforms: {
          uWinter: this.sharedUniforms.uWinter,
          uBlinkMask: this.sharedUniforms.uBlinkMask,
        },
        transparent: true,
        depthWrite: false,
        depthTest: true,
      });
      this.disposables.push(corneaMat);
      for (const m of this.rig.corneaMeshes) {
        m.material.dispose();
        m.material = corneaMat;
        m.renderOrder = 4;
      }
      return;
    }

    // Fallback cornea domes for painted-eye models
    const r = this.headAnalysis.landmarks.eyeRadius * 0.88;
    const leftCornea = buildCorneaDome(r, this.sharedUniforms);
    const rightCornea = buildCorneaDome(r, this.sharedUniforms);
    this.scene.add(leftCornea.mesh, rightCornea.mesh);
    this.corneaOverlays.push(
      { side: 'left', mesh: leftCornea.mesh, radius: r, anchorIdx: this.headAnalysis.anchorVertices.eyeLeft },
      { side: 'right', mesh: rightCornea.mesh, radius: r, anchorIdx: this.headAnalysis.anchorVertices.eyeRight },
    );
    this.disposables.push(...leftCornea.disposables, ...rightCornea.disposables);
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

  pose(presetOrOptions = 'front') {
    if (!this.loaded) return;
    const opts =
      typeof presetOrOptions === 'string' ? { preset: presetOrOptions } : { ...presetOrOptions };
    const preset = opts.preset || this.currentPreset || 'front';
    this.currentPreset = preset;

    // Camera offsets in bear's TRUE LIVE HEAD BASIS (headRight, headUp, snoutFwd)
    if (preset === 'front') {
      this.poseState.headTiltDeg = opts.headTiltDeg ?? 9.5;
      this.poseState.headPitchDownDeg = opts.headPitchDownDeg ?? 13.5;
      // Head ~30 cm from player's eyes: centered curious face, fuzzy ears & neck framed in winter sky!
      this.poseState.cameraOffset.set(0.0, 0.098, 0.295);
      this.poseState.lookOffset.set(0.0, 0.015, -0.025);
      this.poseState.fov = 44;
      this.poseState.focusDist = 0.30;
      this.poseState.swayAmp = 0.25;
      this.poseState.manualBlink = opts.blink ?? 0.0;
      this.poseState.breathEnabled = true;
    } else if (preset === 'three-quarter') {
      this.poseState.headTiltDeg = opts.headTiltDeg ?? 7.5;
      this.poseState.headPitchDownDeg = opts.headPitchDownDeg ?? 10.5;
      // Three-quarter portrait (~36 deg off snout axis): full ear room, shaggy neck ruff, blazing golden rim!
      this.poseState.cameraOffset.set(-0.242, 0.096, 0.302);
      this.poseState.lookOffset.set(0.012, 0.032, -0.035);
      this.poseState.fov = 44;
      this.poseState.focusDist = 0.34;
      this.poseState.swayAmp = 0.20;
      this.poseState.manualBlink = opts.blink ?? 0.0;
      this.poseState.breathEnabled = true;
    } else if (preset === 'muzzle-15cm') {
      this.poseState.headTiltDeg = opts.headTiltDeg ?? 5.5;
      this.poseState.headPitchDownDeg = opts.headPitchDownDeg ?? 11.5;
      // Intimate 15 cm macro: wet pebbled leather nose right in front of your face, warm curious eyes above!
      this.poseState.cameraOffset.set(0.004, 0.068, 0.140);
      this.poseState.lookOffset.set(0.0, 0.022, 0.032);
      this.poseState.fov = 48;
      this.poseState.focusDist = 0.15;
      this.poseState.swayAmp = 0.12;
      this.poseState.manualBlink = opts.blink ?? 0.0;
      this.poseState.breathEnabled = true;
    } else if (preset === 'clip') {
      this.poseState.headTiltDeg = opts.headTiltDeg ?? 8.5;
      this.poseState.headPitchDownDeg = opts.headPitchDownDeg ?? 13.0;
      this.poseState.cameraOffset.set(0.0, 0.098, 0.302);
      this.poseState.lookOffset.set(0.0, 0.016, -0.025);
      this.poseState.fov = 44;
      this.poseState.focusDist = 0.30;
      this.poseState.swayAmp = 1.0;
      this.poseState.manualBlink = null;
      this.poseState.breathEnabled = true;
    }

    if (opts.furEnabled !== undefined) {
      this.poseState.furEnabled = Boolean(opts.furEnabled);
      for (const f of this.coats) {
        f.mesh.visible = this.poseState.furEnabled;
      }
    }

    this.camera.fov = this.poseState.fov;
    this.camera.updateProjectionMatrix();

    if (opts.resetClock) {
      this.time = 0;
      this._clipHome = null;
      this._steamCooldown = 0;
      this.env.resetSteam();
      if (this.mixer) {
        this.mixer.stopAllAction();
        const startAct = this.clipActions.sniff || this.clipActions.breathe || this.clipActions.idle;
        if (startAct) {
          this.activeAction = startAct;
          this._clipPhaseTag = 'sniff';
          startAct.reset().setEffectiveWeight(1).play();
        }
      }
    }

    if (typeof opts.clipTime === 'number' && opts.clipTime >= 0) {
      const steps = Math.max(1, Math.round(opts.clipTime * 60));
      const stepDt = opts.clipTime / steps;
      for (let i = 0; i < steps; i += 1) {
        this._stepSimulation(stepDt, false);
      }
    } else {
      this._stepSimulation(1 / 60, false);
    }

    this.renderer.render(this.scene, this.camera);
  }

  _computeAutoBlink(t) {
    if (!this.rig.capabilities.hasLids) return 0;
    // One crisp, quick natural blink across the 8-second sequence (centered at t = 4.15 s, 0.24 s total)
    const cycleT = t % 8.0;
    const center = 4.15;
    const dur = 0.24;
    const d = cycleT - center;
    if (d < -dur * 0.42 || d > dur * 0.58) return 0;
    if (d < 0) {
      const u = 1 + d / (dur * 0.42);
      return u * u * (3 - 2 * u);
    }
    if (d < dur * 0.14) return 1.0;
    const u = 1 - (d - dur * 0.14) / (dur * 0.44);
    return u > 0 ? u * u * (3 - 2 * u) : 0;
  }

  _getSkinnedVertexWorld(vIdx, out) {
    const pos = this.bearSkinnedMesh.geometry.attributes.position;
    out.fromBufferAttribute(pos, vIdx);
    this.bearSkinnedMesh.applyBoneTransform(vIdx, out);
    out.applyMatrix4(this.bearSkinnedMesh.matrixWorld);
    return out;
  }

  _emitPairBreathPuffs(intensity = 1.0) {
    this.bearSkinnedMesh.updateMatrixWorld(true);
    const pL = this.rig.bones.nostrilLeft
      ? this.rig.bones.nostrilLeft.getWorldPosition(this._tmpA)
      : this._getSkinnedVertexWorld(this.headAnalysis.anchorVertices.nostrilLeft, this._tmpA);
    const pR = this.rig.bones.nostrilRight
      ? this.rig.bones.nostrilRight.getWorldPosition(this._tmpB)
      : this._getSkinnedVertexWorld(this.headAnalysis.anchorVertices.nostrilRight, this._tmpB);

    // The joint sits just inside the nostril. Move to the leading edge of the
    // skin in skull space before releasing the breath into world space.
    const dirL = this._tmpI.copy(this._liveSnoutFwd).addScaledVector(this._liveHeadUp, -0.26)
      .addScaledVector(this._liveHeadRight, 0.16).normalize();
    const dirR = this._tmpJ.copy(this._liveSnoutFwd).addScaledVector(this._liveHeadUp, -0.26)
      .addScaledVector(this._liveHeadRight, -0.16).normalize();
    const startL = this._tmpK.set(0, 0, 0.008).applyMatrix3(this.sharedUniforms.uSkull.value).add(pL);
    const startR = this._tmpL.set(0, 0, 0.008).applyMatrix3(this.sharedUniforms.uSkull.value).add(pR);
    this.env.emitNostrilPuff(startL, dirL, intensity);
    this.env.emitNostrilPuff(startR, dirR, intensity);
  }

  _restoreRestBones() {
    for (const [name, q] of this._restBoneQuats.entries()) {
      const b = this.rig.boneMap.get(name);
      if (b) {
        b.quaternion.copy(q);
        const rp = this._restBonePos.get(name);
        if (rp) b.position.copy(rp);
      }
    }
  }

  _rotateBone(bone, axis, angleRad) {
    if (!bone || Math.abs(angleRad) < 1e-6) return;
    this._tmpQ.setFromAxisAngle(axis, angleRad);
    bone.quaternion.multiply(this._tmpQ);
  }

  _translateBone(bone, dx, dy, dz) {
    if (!bone) return;
    bone.position.x += dx;
    bone.position.y += dy;
    bone.position.z += dz;
  }

  _stepSimulation(dt, renderAfter = true) {
    this.time += dt;
    this.sharedUniforms.uTime.value = this.time;

    // 1. Pose strategy:
    //    - When `lean-in` + `sniff` clips exist (production game bear): hold the exact end
    //      of `lean-in` (2.6 s, bear naturally leaning down over the snow with nose at y=0.30 m),
    //      then layer `sniff` movement deltas onto nostrils & head!
    //    - Otherwise (raw boneless/clipless rig): use rest pose + procedural curious motion.
    const hasLeanSniff = Boolean(this._leanInEndPose && this._sniffBasePose && this.mixer);
    const hasClips = this.rig.capabilities.hasClips && Boolean(this.mixer);
    const ctrl = this.rig.profile.controls;
    const t = this.time;
    const sway = this.poseState.swayAmp;
    const breathPhase = (t + 0.45) % 2.3;

    if (hasLeanSniff) {
      // Sample live `sniff` movement deltas relative to sniff(t=0) (zero heap allocations!)
      this._restoreRestBones();
      this.mixer.update(dt);
      for (const [name, base] of this._sniffBasePose.entries()) {
        const b = this.rig.boneMap.get(name);
        const out = this._tmpSniffDelta.get(name);
        if (!b || !out) continue;
        out.dp.subVectors(b.position, base.pos);
        out.dq.copy(base.invQuat).multiply(b.quaternion);
      }

      // Restore exact held end of `lean-in` across the entire skeleton
      for (const [name, pose] of this._leanInEndPose.entries()) {
        const b = this.rig.boneMap.get(name);
        if (!b) continue;
        b.position.copy(pose.pos);
        b.quaternion.copy(pose.quat);
      }

      // Layer sniff movement on the neck, head and nostrils.
      for (const [name, delta] of this._tmpSniffDelta.entries()) {
        const b = this.rig.boneMap.get(name);
        if (!b) continue;
        b.position.add(delta.dp);
        b.quaternion.multiply(delta.dq);
      }

      // Keep jaw softly closed (no sky gap or teeth) and add gentle curious tilt + brow lift
      if (this.rig.bones.jaw) {
        const qRestJaw = this._restBoneQuats.get(this.rig.bones.jaw.name);
        if (qRestJaw) this.rig.bones.jaw.quaternion.copy(qRestJaw);
      }
      const tiltWave = (Math.sin(t * 0.78) * 0.085 + Math.sin(t * 0.39 + 0.4) * 0.035) * sway;
      const tiltRad = THREE.MathUtils.degToRad(this.poseState.headTiltDeg * 0.72) + tiltWave;
      const pollBone = this.rig.bones.neck?.[1] || null;
      const headBone = this.rig.bones.head || null;
      if (pollBone) this._rotateBone(pollBone, this._axisTilt, tiltRad * 0.45);
      if (headBone) {
        // The full lean points at the player's chest. Lift the muzzle so the
        // eyes meet the player and the winter horizon stays behind the face.
        this._rotateBone(this.rig.bones.neck?.[0], this._axisPitch, THREE.MathUtils.degToRad(-10));
        this._rotateBone(pollBone, this._axisPitch, THREE.MathUtils.degToRad(-10));
        this._rotateBone(headBone, this._axisPitch, THREE.MathUtils.degToRad(-9));
        this._rotateBone(headBone, this._axisTilt, tiltRad * 0.55);
      }
      if (this.rig.bones.eyeLeft && this.rig.bones.eyeRight) {
        this.rig.bones.eyeLeft.rotation.set(-0.062, -0.037, 0);
        this.rig.bones.eyeRight.rotation.set(-0.062, 0.037, 0);
      }
      if (this.rig.capabilities.hasBrows) {
        this._translateBone(this.rig.bones.browLeft, 0, 0.0018, 0);
        this._translateBone(this.rig.bones.browRight, 0, 0.0010, 0);
      }
    } else {
      this._restoreRestBones();
      if (hasClips) this.mixer.update(dt);

      const tiltWave = (Math.sin(t * 0.85) * 0.13 + Math.sin(t * 0.41 + 0.5) * 0.06) * sway;
      const tiltRad = THREE.MathUtils.degToRad(this.poseState.headTiltDeg) + tiltWave;
      const yawWave = Math.sin(t * 0.62 - 0.35) * 0.075 * sway;
      const sniffA = Math.exp(-Math.pow((breathPhase - 1.10) / 0.14, 2));
      const sniffB = Math.exp(-Math.pow((breathPhase - 1.48) / 0.14, 2));
      const sniffAmt = Math.min(1.0, (sniffA + sniffB * 0.85) * (0.35 + 0.65 * sway));
      const pitchRad =
        THREE.MathUtils.degToRad(this.poseState.headPitchDownDeg) +
        Math.sin(t * 1.15) * 0.025 * sway +
        sniffAmt * 0.036;

      const neckBone = this.rig.bones.neck?.[0] || null;
      const pollBone = this.rig.bones.neck?.[1] || null;
      const headBone = this.rig.bones.head || null;
      const chestBone = this.rig.bones.chest || null;

      if (neckBone) {
        this._rotateBone(neckBone, this._axisPitch, pitchRad * ctrl.neckShare);
        this._rotateBone(neckBone, this._axisYaw, yawWave * ctrl.neckShare);
        this._rotateBone(neckBone, this._axisTilt, tiltRad * ctrl.neckShare);
      }
      if (pollBone) {
        this._rotateBone(pollBone, this._axisPitch, pitchRad * ctrl.pollShare);
        this._rotateBone(pollBone, this._axisYaw, yawWave * ctrl.pollShare);
        this._rotateBone(pollBone, this._axisTilt, tiltRad * ctrl.pollShare);
      }
      if (headBone) {
        this._rotateBone(headBone, this._axisPitch, pitchRad * ctrl.headShare);
        this._rotateBone(headBone, this._axisYaw, yawWave * ctrl.headShare);
        this._rotateBone(headBone, this._axisTilt, tiltRad * ctrl.headShare);
      }
      if (chestBone) {
        this._rotateBone(chestBone, this._axisPitch, Math.sin(t * 2.7) * 0.014 * sway);
      }
      if (this.rig.bones.belly && ctrl.bellyBreathMaxM > 0) {
        this._translateBone(this.rig.bones.belly, 0, Math.sin(t * 2.7) * ctrl.bellyBreathMaxM * 0.55 * sway, 0);
      }
      if (this.rig.capabilities.hasNostrils) {
        this._translateBone(this.rig.bones.nostrilLeft, ctrl.nostrilFlareLeftX * sniffAmt, 0, 0);
        this._translateBone(this.rig.bones.nostrilRight, ctrl.nostrilFlareRightX * sniffAmt, 0, 0);
      }
      if (this.rig.capabilities.hasBrows) {
        const browWave = Math.sin(t * 0.85) * 0.0014 * sway;
        this._translateBone(this.rig.bones.browLeft, 0, 0.0046 + browWave + sniffAmt * 0.0012, 0);
        this._translateBone(this.rig.bones.browRight, 0, 0.0022 - browWave * 0.4 + sniffAmt * 0.0008, 0);
      }
    }

    // Real full anatomical blink: strictly open (0) in stills, ONE quick natural blink in the 8 s clip!
    let blinkAmt = 0;
    if (this.rig.capabilities.hasLids) {
      blinkAmt =
        this.poseState.manualBlink !== null
          ? this.poseState.manualBlink
          : this._computeAutoBlink(t);
      const topRad = THREE.MathUtils.degToRad(ctrl.lidTopMaxDeg * blinkAmt);
      const botRad = THREE.MathUtils.degToRad(ctrl.lidBottomMaxDeg * blinkAmt);
      const qRestTopL = this._restBoneQuats.get(this.rig.bones.lidLeftUpper?.name);
      const qRestTopR = this._restBoneQuats.get(this.rig.bones.lidRightUpper?.name);
      const qRestBotL = this._restBoneQuats.get(this.rig.bones.lidLeftLower?.name);
      const qRestBotR = this._restBoneQuats.get(this.rig.bones.lidRightLower?.name);
      if (qRestTopL) this.rig.bones.lidLeftUpper.quaternion.copy(qRestTopL);
      if (qRestTopR) this.rig.bones.lidRightUpper.quaternion.copy(qRestTopR);
      if (qRestBotL) this.rig.bones.lidLeftLower.quaternion.copy(qRestBotL);
      if (qRestBotR) this.rig.bones.lidRightLower.quaternion.copy(qRestBotR);
      if (blinkAmt > 0.001) {
        this._rotateBone(this.rig.bones.lidLeftUpper, this._axisLid, topRad);
        this._rotateBone(this.rig.bones.lidRightUpper, this._axisLid, topRad);
        this._rotateBone(this.rig.bones.lidLeftLower, this._axisLid, botRad);
        this._rotateBone(this.rig.bones.lidRightLower, this._axisLid, botRad);
      }
    }

    this.sharedUniforms.uBlinkMask.value =
      1.0 - Math.min(1.0, Math.max(0.0, (blinkAmt - 0.25) / 0.55));

    this.bearRigRoot.updateMatrixWorld(true);
    for (const sm of this.rig.skinnedMeshes) {
      sm.skeleton?.update();
    }

    if (this.rig.bones.head) {
      this.sharedUniforms.uSkull.value.setFromMatrix4(this.rig.bones.head.matrixWorld);
    }
    // 3. Compute exact TRUE live bear HEAD BASIS from live bones/anchors
    const eyeLPos = this.rig.bones.eyeLeft
      ? this.rig.bones.eyeLeft.getWorldPosition(this._tmpD)
      : this._getSkinnedVertexWorld(this.headAnalysis.anchorVertices.eyeLeft, this._tmpD);
    const eyeRPos = this.rig.bones.eyeRight
      ? this.rig.bones.eyeRight.getWorldPosition(this._tmpE)
      : this._getSkinnedVertexWorld(this.headAnalysis.anchorVertices.eyeRight, this._tmpE);
    const noseTip = this.rig.bones.nose
      ? this.rig.bones.nose.getWorldPosition(this._tmpC)
      : this._getSkinnedVertexWorld(this.headAnalysis.anchorVertices.noseTip, this._tmpC);

    const eyeMid = this._tmpB.copy(eyeLPos).add(eyeRPos).multiplyScalar(0.5);
    const snoutFwd = this._tmpF.subVectors(noseTip, eyeMid).normalize();
    const bearLeft = this._tmpG.subVectors(eyeLPos, eyeRPos).normalize();
    const headUp = this._tmpH.crossVectors(snoutFwd, bearLeft).normalize();
    const headRight = this._tmpG.crossVectors(headUp, snoutFwd).normalize();

    this._liveHeadRight = (this._liveHeadRight || new THREE.Vector3()).copy(headRight);
    this._liveHeadUp = (this._liveHeadUp || new THREE.Vector3()).copy(headUp);
    this._liveSnoutFwd = (this._liveSnoutFwd || new THREE.Vector3()).copy(snoutFwd);

    // Update fallback cornea domes only on painted-eye models
    if (this.corneaOverlays.length > 0) {
      const eyeVisible = blinkAmt < 0.88;
      this._tmpM.makeBasis(headRight, headUp, snoutFwd);
      this._tmpQ.setFromRotationMatrix(this._tmpM);
      for (const ov of this.corneaOverlays) {
        const surfPos = ov.side === 'left' ? eyeLPos : eyeRPos;
        const inset = ov.radius * 0.83;
        ov.mesh.position.copy(surfPos).addScaledVector(snoutFwd, -inset);
        ov.mesh.quaternion.copy(this._tmpQ);
        ov.mesh.visible = eyeVisible;
      }
    }

    // Gentle curious lean-in during the 8 s clip (~32 cm -> 27 cm -> 32 cm)
    const leanIn = this.currentPreset === 'clip' ? Math.sin(t * 0.78) * 0.026 : 0;
    const breathMicroY = Math.sin(t * 1.5) * 0.002 * sway;

    const off = this.poseState.cameraOffset;
    this.camera.position
      .copy(noseTip)
      .addScaledVector(headRight, off.x)
      .addScaledVector(headUp, off.y + breathMicroY)
      .addScaledVector(snoutFwd, off.z - leanIn);

    const lookOff = this.poseState.lookOffset;
    const lookTarget = this._tmpA
      .copy(eyeMid)
      .lerp(noseTip, 0.42)
      .addScaledVector(headRight, lookOff.x)
      .addScaledVector(headUp, lookOff.y)
      .addScaledVector(snoutFwd, lookOff.z);
    if (this.currentPreset === 'clip') {
      // Keep the player's head anchored so the bear can actually sniff closer.
      this._clipHome ??= { eye: this.camera.position.clone(), target: lookTarget.clone() };
      this.camera.position.lerp(this._clipHome.eye, 0.64);
      lookTarget.lerp(this._clipHome.target, 0.58);
    }
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(lookTarget);

    this.lastMetrics = {
      rigId: this.rig.profile.id,
      noseDistanceCm: Math.round(this.camera.position.distanceTo(noseTip) * 1000) / 10,
      eyeDistanceCm: Math.round(this.camera.position.distanceTo(eyeMid) * 1000) / 10,
      snoutFwdY: Math.round(snoutFwd.y * 100) / 100,
      blinkAmount: Math.round(blinkAmt * 1000) / 1000,
      preset: this.currentPreset,
      furEnabled: this.poseState.furEnabled,
    };

    // 4. Rhythmic sunlit breath steam exhales from both nostrils
    if (this.poseState.breathEnabled) {
      // The sniff clip has two pairs of intakes. Air leaves after each pair.
      const beat = t % 3;
      const phase = beat < 1.5 ? (beat - 0.94) / 0.39 : (beat - 2.21) / 0.69;
      this._steamCooldown -= dt;
      if (phase > 0 && phase < 1) {
        if (this._steamCooldown <= 0) {
          const pressure = Math.sin(Math.PI * phase);
          this._emitPairBreathPuffs(pressure * (beat < 1.5 ? 0.79 : 1.0));
          this._steamCooldown += 1 / 30;
        }
      } else {
        this._steamCooldown = 0;
      }
    }

    // 5. Update depth-blurred falling snow & sunlit breath plumes
    this.renderer.getDrawingBufferSize(this._tmpDrawSize);
    this.env.update(dt, t, this.camera, this.poseState.focusDist, this._tmpDrawSize.y || 1080);

    if (renderAfter) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  update(dtSec = 1 / 60) {
    if (!this.loaded || this.disposed) return;
    const dt = Math.min(Math.max(dtSec, 0.001), 0.1);
    this._stepSimulation(dt, true);
  }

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
      rigId: this.rig?.profile?.id || null,
      capabilities: this.rig?.capabilities || null,
      preset: this.currentPreset,
      time: Math.round(this.time * 1000) / 1000,
      drawingBuffer: { width: drawSize.x, height: drawSize.y },
      furStats: this._getAggregatedFurStats(),
      metrics: this.lastMetrics || null,
      drawCalls: this.renderer?.info?.render?.calls ?? 0,
      triangles: this.renderer?.info?.render?.triangles ?? 0,
    };
  }

  _disposeGltf(gltf) {
    if (!gltf?.scene) return;
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry?.dispose?.();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        for (const v of Object.values(m)) {
          if (v?.isTexture) v.dispose();
        }
        m.dispose?.();
      }
      o.skeleton?.dispose?.();
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.loaded = false;

    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    for (const f of this.coats) {
      f.mesh.removeFromParent();
      f.geometry.dispose();
      f.material.dispose();
    }
    this.coats = [];
    if (this.env) {
      this.env.dispose();
      this.env = null;
    }
    for (const d of this.disposables) {
      d?.dispose?.();
    }
    this.disposables = [];
    this.corneaOverlays = [];
    if (this.gltf) {
      this._disposeGltf(this.gltf);
      this.gltf = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
  }
}
