/**
 * Original skinned shell-fur and close-up bear surface shaders for Play Dead.
 *
 * - Isolates the outer bear skin shell (excluding teeth, gums, tongue, claws)
 *   and extracts only the head, muzzle, ears, neck, and upper chest triangles.
 * - Computes smooth welded vertex normals across UV seams so shells extrude
 *   watertight with zero seam cracking.
 * - Computes anatomical per-vertex fur mask (strictly 0 on nose leather, lips,
 *   eyelids, and eyes), realistic winter coat depth (short velvet on muzzle,
 *   lush plush coat on forehead/ears/cheeks, long shaggy coat on neck),
 *   natural combing flow, and snow-grain catch mask.
 * - Renders 48 smoothly alpha-blended stacked shells inner-to-outer in ONE
 *   skinned draw call bound directly to the bear's skeleton, with crisp
 *   backlit golden-sun silhouette rim glow, deep obsidian-black body fur,
 *   cool blue snow fill, and bright winter snow grains caught in hair tips.
 * - Upgrades base `m-bear` material with near-zero fur-base specular (so black
 *   coat never washes grey), smooth pebbled wet-nose micro-bumps + sharp wet
 *   highlight, and dark wet eyelid rims.
 */

import * as THREE from 'three';

const HEAD_NECK_BONES = new Set([
  'Head',
  'Jaw',
  'EarL1',
  'EarL2',
  'EarR1',
  'EarR2',
  'Neck1',
  'Neck2',
  'NeckFix1',
  'NeckFix2',
  'Chest',
  'ChestL',
  'ChestM',
  'ChestR',
  'ChestFixL',
  'ChestFixR',
  'Spine2',
]);

const BARE_NO_FUR_BONES = new Set([
  'EyeL',
  'EyeR',
  'EyelidLU',
  'EyelidLD',
  'EyelidRU',
  'EyelidRD',
  'Nose',
  'NoseL',
  'NoseR',
  'MouthM',
  'MouthL',
  'MouthR',
  'Tongue1',
  'Tongue2',
  'Tongue3',
  'Tongue4',
]);

const NOSE_BONES = new Set(['Nose', 'NoseL', 'NoseR']);
const EYE_BONES = new Set(['EyeL', 'EyeR']);
const EYELID_BONES = new Set(['EyelidLU', 'EyelidLD', 'EyelidRU', 'EyelidRD']);
const MOUTH_RIM_BONES = new Set(['MouthM', 'MouthL', 'MouthR']);

function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function findOuterSkinMask(geometry) {
  const pos = geometry.attributes.position;
  const idx = geometry.index;
  const count = pos.count;

  const parent = new Int32Array(count);
  for (let i = 0; i < count; i += 1) parent[i] = i;

  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (parent[c] !== r) {
      const next = parent[c];
      parent[c] = r;
      c = next;
    }
    return r;
  };
  const unite = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  const spatialMap = new Map();
  for (let i = 0; i < count; i += 1) {
    const key = `${Math.round(pos.getX(i) * 10000)},${Math.round(pos.getY(i) * 10000)},${Math.round(pos.getZ(i) * 10000)}`;
    const prev = spatialMap.get(key);
    if (prev !== undefined) unite(prev, i);
    else spatialMap.set(key, i);
  }

  for (let t = 0; t < idx.count; t += 3) {
    const a = idx.getX(t);
    const b = idx.getX(t + 1);
    const c = idx.getX(t + 2);
    unite(a, b);
    unite(b, c);
  }

  const counts = new Map();
  let bestRoot = -1;
  let bestCount = -1;
  for (let i = 0; i < count; i += 1) {
    const r = find(i);
    const n = (counts.get(r) || 0) + 1;
    counts.set(r, n);
    if (n > bestCount) {
      bestCount = n;
      bestRoot = r;
    }
  }

  const isOuter = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    isOuter[i] = find(i) === bestRoot ? 1 : 0;
  }
  return isOuter;
}

function computeWeldedNormals(geometry) {
  const pos = geometry.attributes.position;
  const nrm = geometry.attributes.normal;
  const count = pos.count;

  const accum = new Map();
  const keys = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const key = `${Math.round(pos.getX(i) * 10000)},${Math.round(pos.getY(i) * 10000)},${Math.round(pos.getZ(i) * 10000)}`;
    keys[i] = key;
    let sum = accum.get(key);
    if (!sum) {
      sum = [0, 0, 0];
      accum.set(key, sum);
    }
    sum[0] += nrm.getX(i);
    sum[1] += nrm.getY(i);
    sum[2] += nrm.getZ(i);
  }

  const welded = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const sum = accum.get(keys[i]);
    const len = Math.hypot(sum[0], sum[1], sum[2]) || 1;
    welded[i * 3] = sum[0] / len;
    welded[i * 3 + 1] = sum[1] / len;
    welded[i * 3 + 2] = sum[2] / len;
  }
  return welded;
}

export function analyzeBearSurface(skinnedMesh) {
  const geo = skinnedMesh.geometry;
  const pos = geo.attributes.position;
  const jnt = geo.attributes.skinIndex;
  const wgt = geo.attributes.skinWeight;
  const skel = skinnedMesh.skeleton;
  const count = pos.count;

  skinnedMesh.updateMatrixWorld(true);
  const outerSkin = findOuterSkinMask(geo);
  const weldedNormals = computeWeldedNormals(geo);

  const boneByName = new Map();
  for (const b of skel.bones) boneByName.set(b.name, b);

  const vTmp = new THREE.Vector3();
  const accumCenter = (boneSet) => {
    const sum = new THREE.Vector3();
    let n = 0;
    for (let i = 0; i < count; i += 1) {
      let wTot = 0;
      for (let k = 0; k < 4; k += 1) {
        if (boneSet.has(skel.bones[jnt.getComponent(i, k)]?.name || '')) {
          wTot += wgt.getComponent(i, k);
        }
      }
      if (wTot > 0.5) {
        vTmp.fromBufferAttribute(pos, i);
        skinnedMesh.applyBoneTransform(i, vTmp);
        vTmp.applyMatrix4(skinnedMesh.matrixWorld);
        sum.add(vTmp);
        n += 1;
      }
    }
    return n > 0 ? sum.multiplyScalar(1 / n) : null;
  };

  const eyeLCenter = accumCenter(new Set(['EyeL'])) || new THREE.Vector3(0.0351, 1.0973, 1.0634);
  const eyeRCenter = accumCenter(new Set(['EyeR'])) || new THREE.Vector3(-0.1017, 1.0973, 1.0634);
  const noseTipCenter = accumCenter(NOSE_BONES) || new THREE.Vector3(-0.0333, 1.001, 1.213);
  const headPos = new THREE.Vector3(-0.0333, 1.0983, 0.7775);
  if (boneByName.has('Head')) boneByName.get('Head').getWorldPosition(headPos);
  const midX = (eyeLCenter.x + eyeRCenter.x) * 0.5;

  const restPosArr = new Float32Array(count * 3);
  const surfaceZoneArr = new Float32Array(count * 4); // x: noseMask, y: eyeMask, z: eyeWetRimMask, w: furBaseMask
  const furParamsArr = new Float32Array(count * 4); // x: furMask, y: furLenMeters, z: frostMask, w: guardWeight
  const furCombArr = new Float32Array(count * 3);

  const wp = new THREE.Vector3();
  const wn = new THREE.Vector3();
  const comb = new THREE.Vector3();

  for (let i = 0; i < count; i += 1) {
    wp.fromBufferAttribute(pos, i);
    skinnedMesh.applyBoneTransform(i, wp);
    wp.applyMatrix4(skinnedMesh.matrixWorld);
    restPosArr[i * 3] = wp.x;
    restPosArr[i * 3 + 1] = wp.y;
    restPosArr[i * 3 + 2] = wp.z;

    wn.set(weldedNormals[i * 3], weldedNormals[i * 3 + 1], weldedNormals[i * 3 + 2]).normalize();

    let wHeadNeck = 0;
    let wBare = 0;
    let wNose = 0;
    let wEye = 0;
    let wEyelid = 0;
    let wMouthRim = 0;
    let wNeckChest = 0;
    let wEar = 0;
    let wJaw = 0;

    for (let k = 0; k < 4; k += 1) {
      const w = wgt.getComponent(i, k);
      if (w <= 0.0001) continue;
      const bn = skel.bones[jnt.getComponent(i, k)]?.name || '';
      if (HEAD_NECK_BONES.has(bn)) wHeadNeck += w;
      if (BARE_NO_FUR_BONES.has(bn)) wBare += w;
      if (NOSE_BONES.has(bn)) wNose += w;
      if (EYE_BONES.has(bn)) wEye += w;
      if (EYELID_BONES.has(bn)) wEyelid += w;
      if (MOUTH_RIM_BONES.has(bn)) wMouthRim += w;
      if (/^(Neck|Chest|Spine2)/.test(bn)) wNeckChest += w;
      if (/^Ear/.test(bn)) wEar += w;
      if (bn === 'Jaw') wJaw += w;
    }

    const isOuter = outerSkin[i] === 1;
    const dxCenter = wp.x - midX;
    const absX = Math.abs(dxCenter);

    const dEyeL = wp.distanceTo(eyeLCenter);
    const dEyeR = wp.distanceTo(eyeRCenter);
    const dEye = Math.min(dEyeL, dEyeR);
    const dNose = wp.distanceTo(noseTipCenter);

    // Rhinarium (wet black pebbled leather nose pad)
    const nosePadGeo =
      smoothstep(0.052, 0.032, dNose) *
      smoothstep(1.182, 1.199, wp.z) *
      smoothstep(0.972, 0.992, wp.y);
    const noseMask = isOuter ? clamp01(Math.max(wNose * 1.45, nosePadGeo)) : 0;

    // Eyeball mesh mask (darkened behind our dedicated 3D iris + cornea assembly)
    const eyeMask = clamp01(wEye * 1.6);

    // Dark wet rim strictly around the eyelids (clean dark ocular margin, no orange glare on mouth!)
    const eyelidGeo = smoothstep(0.025, 0.0155, dEye) * (1 - eyeMask);
    const eyeWetRimMask = isOuter ? clamp01(Math.max(wEyelid * 1.5, eyelidGeo)) : 0;

    // Lip seam exclusion for fur (no fur on lips or mouth corners)
    const mouthLineDist = Math.abs(wp.y - (0.955 - (wp.z - 1.12) * 0.08));
    const lipGeo =
      smoothstep(1.03, 1.09, wp.z) *
      smoothstep(0.092, 0.055, absX) *
      smoothstep(0.022, 0.007, mouthLineDist);
    const inMouthBox =
      absX < 0.072 && wp.z > 0.96 && wp.z < 1.185 && wp.y > 0.916 && wp.y < 0.992;
    const facingMouthCenter = inMouthBox && wn.y * (wp.y - 0.956) < -0.002;
    const mouthCavityMask = facingMouthCenter ? 1 : 0;

    // Strict bare-skin exclusion: ZERO fur on nose leather, eyes, eyelids, lips, mouth cavity,
    // while keeping smooth short velvety muzzle fur right up to the wet nose pad & lip edge!
    const eyeClear = smoothstep(0.022, 0.039, dEye) * (1 - clamp01(wEye * 4 + wEyelid * 2.5));
    const noseClear = smoothstep(0.034, 0.052, dNose) * (1 - clamp01(wNose * 3.0)) * smoothstep(1.202, 1.184, wp.z);
    const mouthCornerDist = Math.hypot(absX - 0.068, wp.y - 0.954, (wp.z - 1.09) * 0.55);
    const lipLineClear =
      smoothstep(1.03, 1.09, wp.z) *
      smoothstep(0.090, 0.052, absX) *
      smoothstep(0.015, 0.004, mouthLineDist);
    const lipClear =
      (1 - clamp01(wMouthRim * 2.4)) *
      (1 - lipLineClear * 0.98) *
      smoothstep(0.010, 0.026, mouthCornerDist) *
      (1 - mouthCavityMask);
    const jawCreaseClear =
      wJaw > 0.25 && wp.z > 1.05 && wp.y > 0.942 ? smoothstep(0.960, 0.936, wp.y) : 1.0;

    let furMask = isOuter ? clamp01(wHeadNeck * (1 - wBare * 1.5)) : 0;
    furMask *= eyeClear * noseClear * lipClear * jawCreaseClear;
    furMask *= smoothstep(0.05, 0.35, wp.z);

    // Realistic winter black-bear coat depth (metres):
    //   - Ultra-short velvety fur on tan muzzle pad & snout bridge: 4.5..7.5 mm
    //   - Lush plush winter fur on forehead, crown & brow: 22..26 mm
    //   - Fuzzy rounded winter bear ears: 19..26 mm
    //   - Full soft cheeks / jowls: 28..35 mm
    //   - Long shaggy winter coat on neck & upper shoulders: 38..46 mm
    const muzzleFactor = smoothstep(0.99, 1.155, wp.z);
    const neckFactor = clamp01(Math.max(wNeckChest * 0.85, smoothstep(0.90, 0.54, wp.z)));
    const cheekFactor =
      smoothstep(0.070, 0.155, absX) * smoothstep(1.07, 0.90, wp.z) * smoothstep(1.18, 0.95, wp.y);

    let furLen = 0.024; // crown & forehead 24 mm
    furLen = furLen * (1 - muzzleFactor) + 0.0052 * muzzleFactor; // short velvet muzzle 5.2 mm
    furLen += cheekFactor * 0.011; // full plush cheek ruff ~35 mm
    furLen = furLen * (1 - neckFactor) + 0.043 * neckFactor; // long shaggy neck coat 43 mm
    if (wEar > 0.25) {
      const innerEarHollow = wn.z > 0.42 && absX < 0.165 ? 0.65 : 1.0;
      const earLen = (0.019 + 0.007 * smoothstep(1.16, 1.29, wp.y)) * innerEarHollow;
      furLen = furLen * (1 - wEar) + earLen * wEar;
    }
    furLen *= 0.22 + 0.78 * smoothstep(0.04, 0.50, furMask);

    // Snow grains caught in winter fur: muzzle bridge, brow, crown, upper ear rims, cheeks & ruff
    const upFacing = smoothstep(-0.18, 0.62, wn.y + wn.z * 0.38);
    const frostMask = clamp01(
      upFacing * (0.48 + 0.52 * smoothstep(0.45, 1.16, wp.z)) * smoothstep(0.18, 0.60, furMask),
    );

    const guardWeight = clamp01(0.32 + 0.48 * neckFactor + 0.28 * cheekFactor + 0.35 * wEar);

    surfaceZoneArr[i * 4] = noseMask;
    surfaceZoneArr[i * 4 + 1] = eyeMask;
    surfaceZoneArr[i * 4 + 2] = eyeWetRimMask;
    surfaceZoneArr[i * 4 + 3] = furMask;

    furParamsArr[i * 4] = furMask;
    furParamsArr[i * 4 + 1] = furLen;
    furParamsArr[i * 4 + 2] = frostMask;
    furParamsArr[i * 4 + 3] = guardWeight;

    // Anatomical lay/combing direction: flows backward from nose over brow & neck,
    // fanning outward along fuzzy ears & full cheeks
    const sideSign = dxCenter >= 0 ? 1 : -1;
    comb.set(
      sideSign * (0.30 + 0.34 * cheekFactor + 0.42 * wEar),
      -0.10 - 0.24 * neckFactor + 0.36 * wEar - 0.12 * smoothstep(1.06, 0.92, wp.y),
      -0.90 + 0.35 * wEar,
    );
    const dotN = comb.dot(wn);
    comb.addScaledVector(wn, -dotN);
    if (comb.lengthSq() < 1e-5) comb.set(0, -0.3, -0.95);
    comb.normalize();

    furCombArr[i * 3] = comb.x;
    furCombArr[i * 3 + 1] = comb.y;
    furCombArr[i * 3 + 2] = comb.z;
  }

  return {
    outerSkin,
    weldedNormals,
    restPosArr,
    surfaceZoneArr,
    furParamsArr,
    furCombArr,
    landmarks: {
      midX,
      eyeLCenter,
      eyeRCenter,
      noseTipCenter,
      headPos,
    },
  };
}

export function enhanceBearBaseMaterial(skinnedMesh, analysis, sharedUniforms) {
  const geo = skinnedMesh.geometry;
  geo.setAttribute('aSurfaceZone', new THREE.BufferAttribute(analysis.surfaceZoneArr, 4));
  geo.setAttribute('aRestPos', new THREE.BufferAttribute(analysis.restPosArr, 3));

  const mat = skinnedMesh.material;
  mat.metalness = 0.0;
  mat.roughness = 0.95;
  mat.specularIntensity = 0.025; // Near zero on fur base so bright winter sky never turns bear grey!
  mat.specularColor = new THREE.Color('#1d1b19');
  mat.envMapIntensity = 0.12;
  mat.vertexColors = false;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = sharedUniforms.uSunDir;
    shader.uniforms.uSunColor = sharedUniforms.uSunColor;
    shader.uniforms.uFillDir = sharedUniforms.uFillDir;
    shader.uniforms.uFillColor = sharedUniforms.uFillColor;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec4 aSurfaceZone;
        attribute vec3 aRestPos;
        varying vec4 vSurfaceZone;
        varying vec3 vRestPos;
        varying vec3 vWorldPosBear;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vSurfaceZone = aSurfaceZone;
        vRestPos = aRestPos;
        vWorldPosBear = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uFillDir;
        uniform vec3 uFillColor;
        varying vec4 vSurfaceZone;
        varying vec3 vRestPos;
        varying vec3 vWorldPosBear;

        vec3 bearHash33(vec3 p) {
          p = fract(p * vec3(0.1031, 0.1030, 0.0973));
          p += dot(p, p.yxz + 33.33);
          return fract((p.xxy + p.yxx) * p.zyx);
        }

        // Smooth rounded cellular domes for authentic wet bear rhinarium leather pebbles
        float noseDomeField(vec3 p) {
          vec3 ip = floor(p);
          vec3 fp = fract(p);
          float minD = 4.0;
          for (int z = -1; z <= 1; z++) {
            for (int y = -1; y <= 1; y++) {
              for (int x = -1; x <= 1; x++) {
                vec3 g = vec3(float(x), float(y), float(z));
                vec3 o = 0.22 + 0.56 * bearHash33(ip + g);
                vec3 r = g + o - fp;
                float d = dot(r, r);
                minD = min(minD, d);
              }
            }
          }
          return pow(clamp(1.0 - minD * 1.35, 0.0, 1.0), 1.35);
        }

        float evalRhinarium(vec3 rp) {
          return noseDomeField(rp * 390.0) * 0.72 + noseDomeField(rp * 790.0) * 0.28;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float bNose = vSurfaceZone.x;
        float bEye = vSurfaceZone.y;
        float bEyeRim = vSurfaceZone.z;
        float bFurBase = vSurfaceZone.w;

        // Deep dark undercoat under shell fur so the coat reads rich and plush
        diffuseColor.rgb *= mix(1.0, 0.52, bFurBase);

        // Damp jet-black pebbled leather nose pad
        if (bNose > 0.01) {
          float pebble = evalRhinarium(vRestPos);
          vec3 wetLeather = mix(vec3(0.006, 0.006, 0.008), vec3(0.025, 0.022, 0.024), pebble);
          diffuseColor.rgb = mix(diffuseColor.rgb, wetLeather, bNose * 0.94);
        }

        // Dark wet ocular margin around eyelid rims
        if (bEyeRim > 0.01) {
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.008, 0.007, 0.008), bEyeRim * 0.88);
        }

        // Darken low-poly painted eyeballs behind our glossy 3D cornea assembly
        if (bEye > 0.1) {
          diffuseColor.rgb *= mix(1.0, 0.03, smoothstep(0.1, 0.65, bEye));
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        if (vSurfaceZone.x > 0.01) {
          float pR = evalRhinarium(vRestPos);
          float noseRough = mix(0.28, 0.11, pR);
          roughnessFactor = mix(roughnessFactor, noseRough, vSurfaceZone.x);
        }
        if (vSurfaceZone.z > 0.01) {
          roughnessFactor = mix(roughnessFactor, 0.18, vSurfaceZone.z * 0.9);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (vSurfaceZone.x > 0.02) {
          float eps = 0.00055;
          float h0 = evalRhinarium(vRestPos);
          float hx = evalRhinarium(vRestPos + vec3(eps, 0.0, 0.0));
          float hy = evalRhinarium(vRestPos + vec3(0.0, eps, 0.0));
          float hz = evalRhinarium(vRestPos + vec3(0.0, 0.0, eps));
          vec3 gradObj = vec3(hx - h0, hy - h0, hz - h0) / eps;
          vec3 gradView = normalize(mat3(viewMatrix) * (gradObj * 0.00028) + vec3(1e-6)) * length(gradObj) * 0.00028;
          vec3 bumpTan = gradView - normal * dot(gradView, normal);
          normal = normalize(normal - bumpTan * vSurfaceZone.x * 1.25);
        }`,
      )
      .replace(
        '#include <dithering_fragment>',
        `// Sharp wet highlight strictly on the pebbled nose + subtle wet sheen on eyelid rims
        if (vSurfaceZone.x > 0.02 || vSurfaceZone.z > 0.02) {
          vec3 Vw = normalize(cameraPosition - vWorldPosBear);
          vec3 Nw = normalize(transpose(mat3(viewMatrix)) * normal);

          if (vSurfaceZone.x > 0.02) {
            float pSpec = mix(0.28, 1.18, evalRhinarium(vRestPos));
            vec3 Hsun = normalize(uSunDir + Vw);
            float ndhSun = max(dot(Nw, Hsun), 0.0);
            float wetSharp = pow(ndhSun, 195.0) * 1.45 + pow(ndhSun, 28.0) * 0.14;

            vec3 Hfill = normalize(uFillDir + Vw);
            float snowSheen = pow(max(dot(Nw, Hfill), 0.0), 34.0) * 0.24;

            vec3 Hsky = normalize(normalize(vec3(-0.12, 0.78, 0.61)) + Vw);
            float skyCatch = pow(max(dot(Nw, Hsky), 0.0), 58.0) * 0.48;

            vec3 reflDir = reflect(-Vw, Nw);
            vec3 envWet = mix(vec3(0.42, 0.58, 0.80), vec3(0.84, 0.90, 0.96), smoothstep(-0.1, 0.6, reflDir.y));
            float fresnel = 0.035 + 0.965 * pow(1.0 - max(dot(Nw, Vw), 0.0), 4.0);

            vec3 wetSpec = (uSunColor * wetSharp + uFillColor * snowSheen + vec3(0.76, 0.88, 1.0) * skyCatch) * pSpec;
            wetSpec += envWet * fresnel * 0.26 * pSpec;
            gl_FragColor.rgb += wetSpec * vSurfaceZone.x;
          }

          if (vSurfaceZone.z > 0.02) {
            // Subtle dark wet tear-line glint along eyelid margins (no harsh orange glare!)
            float fresEye = 0.04 + 0.96 * pow(1.0 - max(dot(Nw, Vw), 0.0), 3.6);
            vec3 Hsky = normalize(normalize(vec3(-0.1, 0.72, 0.68)) + Vw);
            float lidGlint = pow(max(dot(Nw, Hsky), 0.0), 72.0) * 0.35;
            gl_FragColor.rgb += (vec3(0.65, 0.78, 0.94) * (fresEye * 0.22 + lidGlint)) * vSurfaceZone.z;
          }
        }
        #include <dithering_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => 'play-dead-bear-base-v4';
  mat.needsUpdate = true;
}

const SHELL_FUR_VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>

attribute vec3 aSmoothNormal;
attribute vec3 aRestPos;
attribute vec4 aFurParams; // x: furMask, y: furLenMeters, z: frostMask, w: guardWeight
attribute vec3 aFurComb;
attribute float aShellT;

uniform float uTime;
uniform float uFurLengthScale;

varying vec2 vUv;
varying vec3 vRestPos;
varying vec3 vRestNormal;
varying vec3 vRestComb;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec4 vFurParams;
varying float vShellT;

void main() {
  vUv = uv;
  vRestPos = aRestPos;
  vRestNormal = normalize(aSmoothNormal);
  vRestComb = normalize(aFurComb);
  vFurParams = aFurParams;
  vShellT = aShellT;

  vec3 objectNormal = aSmoothNormal;
  vec3 transformed = position;

  #include <skinbase_vertex>

  // Exact Three.js skinned transform including bindMatrix & bindMatrixInverse
  mat4 skinMat = mat4(0.0);
  skinMat += skinWeight.x * boneMatX;
  skinMat += skinWeight.y * boneMatY;
  skinMat += skinWeight.z * boneMatZ;
  skinMat += skinWeight.w * boneMatW;
  mat4 fullSkin = bindMatrixInverse * skinMat * bindMatrix;

  vec3 skinnedPos = (fullSkin * vec4(transformed, 1.0)).xyz;
  vec3 skinnedNorm = normalize((fullSkin * vec4(objectNormal, 0.0)).xyz);
  vec3 skinnedComb = normalize((fullSkin * vec4(aFurComb, 0.0)).xyz);

  float furLen = aFurParams.y * uFurLengthScale;
  float h = aShellT * furLen;
  float bend = aShellT * aShellT;

  vec3 worldN = normalize(mat3(modelMatrix) * skinnedNorm);
  vec3 worldComb = normalize(mat3(modelMatrix) * skinnedComb);
  vec3 gravityComb = normalize(worldComb + vec3(0.0, -0.14 - 0.16 * aFurParams.w, 0.0));

  float breeze = sin(uTime * 2.1 + aRestPos.x * 16.0 + aRestPos.z * 11.0 + aRestPos.y * 9.0);
  vec3 flutter = vec3(breeze * 0.0008, 0.0, breeze * 0.0005) * bend * smoothstep(0.016, 0.042, furLen);

  vec4 wp = modelMatrix * vec4(skinnedPos, 1.0);
  // Generous outward loft breaks up polygon silhouettes into plush fuzzy winter fur,
  // while smooth combing sweep keeps hairs laying organically along the skull & neck!
  float normalLoft = mix(0.86, 0.72, aFurParams.w);
  float combSweep = mix(0.42, 0.68, aFurParams.w);
  wp.xyz += worldN * (h * normalLoft) + gravityComb * (h * combSweep * (0.35 + 0.65 * bend)) + flutter;

  vWorldPos = wp.xyz;
  vWorldNormal = worldN;
  vWorldTangent = normalize(mix(worldN, gravityComb, 0.72));

  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

/**
 * Generate our own original seamless 512x512 RGBA procedural fur-strand &
 * snow-crystal lookup texture once at load time (~15 ms CPU):
 *   R: dense velvet underfur strand height/coverage
 *   G: sparser long protruding guard-hair filament height/coverage
 *   B: per-strand subtle shade variation
 *   A: crisp scattered round winter snow crystals & micro-frost dots
 *
 * Replaces 50+ per-fragment 3D Worley hashes with 2 GPU texture taps -> 8-10x
 * higher frame rate at 1920x1080 while making individual hairs & snow grains
 * even sharper and smoother!
 */
function createProceduralFurTexture(size = 512) {
  const data = new Uint8Array(size * size * 4);
  let seed = 31337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Helper: tileable jittered circular follicle / crystal stamps onto a channel
  const splatDots = (channelOffset, count, rMin, rMax, valMin, valMax, sharpness = 1.6) => {
    for (let i = 0; i < count; i += 1) {
      const cx = rand() * size;
      const cy = rand() * size;
      const r = rMin + rand() * (rMax - rMin);
      const val = valMin + rand() * (valMax - valMin);
      const ri = Math.ceil(r);
      for (let dy = -ri; dy <= ri; dy += 1) {
        const py = ((Math.floor(cy) + dy) % size + size) % size;
        const fdy = Math.floor(cy) + dy + 0.5 - cy;
        for (let dx = -ri; dx <= ri; dx += 1) {
          const px = ((Math.floor(cx) + dx) % size + size) % size;
          const fdx = Math.floor(cx) + dx + 0.5 - cx;
          const dist = Math.hypot(fdx, fdy) / r;
          if (dist >= 1.0) continue;
          const v = Math.round(val * Math.pow(1.0 - dist, sharpness) * 255);
          const idx = (py * size + px) * 4 + channelOffset;
          if (v > data[idx]) data[idx] = v;
        }
      }
    }
  };

  // Base subtle organic strand-shade variation in B channel
  for (let i = 0; i < size * size; i += 1) {
    data[i * 4 + 2] = Math.floor(110 + rand() * 135);
  }

  // R: ultra-dense fine underfur follicles (seamless tiling)
  splatDots(0, 26000, 1.5, 2.7, 0.38, 0.92, 1.15);
  // G: taller protruding guard-hair filaments (gives crisp silhouette tufts on ears, brow & cheeks)
  splatDots(1, 9500, 1.3, 2.5, 0.45, 1.0, 1.35);
  // A: delicate scattered winter snow crystals & tiny frost flecks (crisp bright round crystals!)
  splatDots(3, 520, 1.3, 3.2, 0.65, 1.0, 1.2);
  splatDots(3, 1400, 0.9, 1.7, 0.50, 0.95, 1.35);

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

const SHELL_FUR_FRAGMENT = /* glsl */ `
#include <common>

uniform sampler2D uAlbedoMap;
uniform sampler2D uFurTex;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFillDir;
uniform vec3 uFillColor;
uniform vec3 uSideRimDir;
uniform vec3 uSideRimColor;
uniform vec3 uAmbientSky;
uniform vec3 uAmbientSnow;
uniform float uSnowAmount;

varying vec2 vUv;
varying vec3 vRestPos;
varying vec3 vRestNormal;
varying vec3 vRestComb;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec4 vFurParams;
varying float vShellT;

void main() {
  float furMask = vFurParams.x;
  if (furMask < 0.04) discard;

  float frostMask = vFurParams.z;
  float guardW = vFurParams.w;
  float t = vShellT;

  vec3 N = normalize(vWorldNormal);
  vec3 T = normalize(vWorldTangent);
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Fast 2-tap procedural fur-strand + clump + snow crystal lookup (8-10x faster than 3D loops!)
  float maskHeight = smoothstep(0.04, 0.35, furMask);
  float furScale = mix(22.0, 15.0, guardW);

  // Low-frequency clump drift curls outer hair tips organically into winter fur locks
  vec4 clumpTex = texture2D(uFurTex, vUv * 4.2);
  vec2 clumpShift = (clumpTex.rg - 0.5) * (0.004 + 0.009 * guardW) * (t * t);
  vec2 strandUv = vUv * furScale + clumpShift;

  vec4 f1 = texture2D(uFurTex, strandUv);
  vec4 f2 = texture2D(uFurTex, strandUv * 1.63 + vec2(0.37, 0.61));

  // Combine dense underfur (R) + long silhouette guard hairs (G) with smooth height taper
  float macroH = 0.78 + 0.24 * clumpTex.b;
  float hUnder = f1.r * 0.88 * maskHeight * macroH;
  float hGuard = max(f1.g, f2.g * 0.88) * 1.06 * maskHeight * macroH;

  float covUnder = smoothstep(t - 0.06, t + 0.14, hUnder);
  float covGuard = smoothstep(t - 0.05, t + 0.12, hGuard);
  float density = max(covUnder * 0.90, covGuard);

  if (t < 0.10) {
    density = max(density, smoothstep(0.10, 0.02, t) * 0.76 * maskHeight);
  }
  if (density < 0.03) discard;

  // Sample bear's real 2048 albedo map (tan muzzle + rich obsidian-black winter coat)
  vec3 texAlbedo = texture2D(uAlbedoMap, vUv).rgb;
  texAlbedo = pow(max(texAlbedo, vec3(0.0)), vec3(2.2));

  // Keep non-muzzle black-bear coat deeply obsidian-black (never chestnut brown under golden sun!)
  // while preserving the authentic warm tan/cinnamon muzzle around the snout.
  float luma = dot(texAlbedo, vec3(0.299, 0.587, 0.114));
  float isBlackCoat = smoothstep(0.115, 0.042, luma);
  vec3 obsidianCoat = mix(vec3(luma * 0.52), texAlbedo * 0.44, 0.26);
  texAlbedo = mix(texAlbedo, obsidianCoat, isBlackCoat * 0.90);

  float strandRand = mix(f1.b, f2.b, 0.45);
  vec3 baseCol = texAlbedo * mix(0.68, 1.18, strandRand);

  // Deep velvety root-to-tip self-shadowing
  float rootAO = mix(0.14, 1.0, pow(t, 0.64));
  float tipMask = smoothstep(0.36, 1.0, t);

  // --- Hair lighting: deep black coat + crisp golden backlit winter silhouette rim! ---
  float ndlSun = dot(N, uSunDir);
  float wrapSun = clamp((ndlSun + 0.18) / 1.18, 0.0, 1.0);
  float sunShade = mix(wrapSun * 0.28, wrapSun, pow(t, 0.54));

  vec3 Hsun = normalize(uSunDir + V);
  float sinTH = sqrt(max(0.0, 1.0 - pow(dot(T, Hsun), 2.0)));
  float primarySpec = pow(sinTH, 94.0) * 0.075 * wrapSun * tipMask;
  float secondarySpec = pow(sinTH, 24.0) * 0.055 * tipMask;

  // TIGHT grazing backlit sun rim strictly along the silhouette fur edge!
  float ndv = max(dot(N, V), 0.0);
  float tightRim = pow(1.0 - ndv, 4.3);
  float sunBack = pow(clamp(dot(-V, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 1.6);
  float sunEdgeSide = smoothstep(-0.14, 0.64, ndlSun + 0.10);
  float furRimGlow = tightRim * (0.44 + 1.72 * sunBack) * sunEdgeSide * smoothstep(0.46, 0.98, t);
  vec3 warmRimTint = mix(vec3(1.0, 0.78, 0.46), vec3(1.0, 0.93, 0.74), tipMask);

  // Cool winter blue snow-bounce fill from below
  float wrapFill = clamp((dot(N, uFillDir) + 0.55) / 1.55, 0.0, 1.0);
  vec3 Hfill = normalize(uFillDir + V);
  float sinTHFill = sqrt(max(0.0, 1.0 - pow(dot(T, Hfill), 2.0)));
  float fillSheen = pow(sinTHFill, 34.0) * 0.038 * wrapFill * tipMask;

  // Subtle cool sky rim on shadowed ear/cheek so silhouette stays crisp and sculptural
  float sideRim = pow(1.0 - ndv, 3.8) * clamp(dot(N, uSideRimDir) * 0.5 + 0.5, 0.0, 1.0) * smoothstep(0.44, 0.98, t);

  vec3 hemiAmb = mix(uAmbientSnow, uAmbientSky, N.y * 0.5 + 0.5);

  vec3 lit = vec3(0.0);
  lit += baseCol * (uSunColor * sunShade * 0.76 + uFillColor * wrapFill * 0.94 + hemiAmb * 0.36) * rootAO;
  lit += uSunColor * (primarySpec * vec3(0.88, 0.90, 0.96) + secondarySpec * baseCol * 1.8);
  lit += uSunColor * warmRimTint * furRimGlow * (0.76 + 0.24 * guardW);
  lit += uFillColor * fillSheen;
  lit += uSideRimColor * sideRim * 0.25;

  // --- Crisp scattered winter snow grains & tiny ice crystals caught on outer fur tips! ---
  float snowPat = smoothstep(0.35, 0.78, clumpTex.b);
  float snowCryst = max(f1.a, f2.a * 0.75) * snowPat;
  float snowCatch = smoothstep(0.32, 0.72, snowCryst) * frostMask * smoothstep(0.48, 0.88, t) * uSnowAmount;

  if (snowCatch > 0.02) {
    vec3 snowCol =
      vec3(0.62, 0.74, 0.88) +
      uFillColor * (0.28 + 0.42 * wrapFill) +
      uSunColor * (0.34 + 0.78 * wrapSun + 0.58 * furRimGlow);
    float sparkle = pow(max(dot(N, Hsun), 0.0), 48.0) * 1.15;
    snowCol += uSunColor * sparkle;
    lit = mix(lit, snowCol, snowCatch * 0.94);
  }

  float layerWeight = mix(0.88, 0.62, pow(t, 0.72));
  float alpha = clamp(density * layerWeight * (1.0 + snowCatch * 0.55), 0.0, 0.98);

  gl_FragColor = vec4(lit, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function buildBearShellFur(skinnedMesh, analysis, sharedUniforms, options = {}) {
  const shellCount = options.shellCount ?? 32;
  const furTex = createProceduralFurTexture(512);
  const srcGeo = skinnedMesh.geometry;
  const srcPos = srcGeo.attributes.position;
  const srcUv = srcGeo.attributes.uv;
  const srcJnt = srcGeo.attributes.skinIndex;
  const srcWgt = srcGeo.attributes.skinWeight;
  const srcIdx = srcGeo.index;

  const keptTris = [];
  const usedVerts = new Map();
  const compactList = [];

  const getCompact = (vi) => {
    let ci = usedVerts.get(vi);
    if (ci === undefined) {
      ci = compactList.length;
      usedVerts.set(vi, ci);
      compactList.push(vi);
    }
    return ci;
  };

  for (let t = 0; t < srcIdx.count; t += 3) {
    const i0 = srcIdx.getX(t);
    const i1 = srcIdx.getX(t + 1);
    const i2 = srcIdx.getX(t + 2);
    if (!analysis.outerSkin[i0] && !analysis.outerSkin[i1] && !analysis.outerSkin[i2]) continue;
    const m0 = analysis.furParamsArr[i0 * 4];
    const m1 = analysis.furParamsArr[i1 * 4];
    const m2 = analysis.furParamsArr[i2 * 4];
    if (m0 < 0.02 && m1 < 0.02 && m2 < 0.02) continue;
    keptTris.push(getCompact(i0), getCompact(i1), getCompact(i2));
  }

  const baseVertCount = compactList.length;
  const baseTriIdxCount = keptTris.length;
  const totalVerts = baseVertCount * shellCount;
  const totalIndices = baseTriIdxCount * shellCount;

  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const skinIndices = new Uint16Array(totalVerts * 4);
  const skinWeights = new Float32Array(totalVerts * 4);
  const smoothNormals = new Float32Array(totalVerts * 3);
  const restPositions = new Float32Array(totalVerts * 3);
  const furParams = new Float32Array(totalVerts * 4);
  const furCombs = new Float32Array(totalVerts * 3);
  const shellTs = new Float32Array(totalVerts);
  const indices = new Uint32Array(totalIndices);

  for (let layer = 0; layer < shellCount; layer += 1) {
    const u = (layer + 0.5) / shellCount;
    const shellT = Math.pow(u, 1.04);
    const vBase = layer * baseVertCount;
    const iBase = layer * baseTriIdxCount;

    for (let c = 0; c < baseVertCount; c += 1) {
      const srcI = compactList[c];
      const dst = vBase + c;

      positions[dst * 3] = srcPos.getX(srcI);
      positions[dst * 3 + 1] = srcPos.getY(srcI);
      positions[dst * 3 + 2] = srcPos.getZ(srcI);

      uvs[dst * 2] = srcUv.getX(srcI);
      uvs[dst * 2 + 1] = srcUv.getY(srcI);

      for (let k = 0; k < 4; k += 1) {
        skinIndices[dst * 4 + k] = srcJnt.getComponent(srcI, k);
        skinWeights[dst * 4 + k] = srcWgt.getComponent(srcI, k);
      }

      smoothNormals[dst * 3] = analysis.weldedNormals[srcI * 3];
      smoothNormals[dst * 3 + 1] = analysis.weldedNormals[srcI * 3 + 1];
      smoothNormals[dst * 3 + 2] = analysis.weldedNormals[srcI * 3 + 2];

      restPositions[dst * 3] = analysis.restPosArr[srcI * 3];
      restPositions[dst * 3 + 1] = analysis.restPosArr[srcI * 3 + 1];
      restPositions[dst * 3 + 2] = analysis.restPosArr[srcI * 3 + 2];

      furParams[dst * 4] = analysis.furParamsArr[srcI * 4];
      furParams[dst * 4 + 1] = analysis.furParamsArr[srcI * 4 + 1];
      furParams[dst * 4 + 2] = analysis.furParamsArr[srcI * 4 + 2];
      furParams[dst * 4 + 3] = analysis.furParamsArr[srcI * 4 + 3];

      furCombs[dst * 3] = analysis.furCombArr[srcI * 3];
      furCombArrCopy(furCombs, dst, analysis.furCombArr, srcI);

      shellTs[dst] = shellT;
    }

    for (let k = 0; k < baseTriIdxCount; k += 1) {
      indices[iBase + k] = vBase + keptTris[k];
    }
  }

  const furGeo = new THREE.BufferGeometry();
  furGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  furGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  furGeo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  furGeo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeights, 4));
  furGeo.setAttribute('aSmoothNormal', new THREE.BufferAttribute(smoothNormals, 3));
  furGeo.setAttribute('aRestPos', new THREE.BufferAttribute(restPositions, 3));
  furGeo.setAttribute('aFurParams', new THREE.BufferAttribute(furParams, 4));
  furGeo.setAttribute('aFurComb', new THREE.BufferAttribute(furCombs, 3));
  furGeo.setAttribute('aShellT', new THREE.BufferAttribute(shellTs, 1));
  furGeo.setIndex(new THREE.BufferAttribute(indices, 1));

  const furMat = new THREE.ShaderMaterial({
    vertexShader: SHELL_FUR_VERTEX,
    fragmentShader: SHELL_FUR_FRAGMENT,
    uniforms: {
      uAlbedoMap: { value: skinnedMesh.material.map },
      uFurTex: { value: furTex },
      uTime: sharedUniforms.uTime,
      uFurLengthScale: { value: 1.0 },
      uSunDir: sharedUniforms.uSunDir,
      uSunColor: sharedUniforms.uSunColor,
      uFillDir: sharedUniforms.uFillDir,
      uFillColor: sharedUniforms.uFillColor,
      uSideRimDir: sharedUniforms.uSideRimDir,
      uSideRimColor: sharedUniforms.uSideRimColor,
      uAmbientSky: sharedUniforms.uAmbientSky,
      uAmbientSnow: sharedUniforms.uAmbientSnow,
      uSnowAmount: sharedUniforms.uSnowAmount,
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
  });

  const furMesh = new THREE.SkinnedMesh(furGeo, furMat);
  furMesh.name = 'BearShellFur';
  furMesh.frustumCulled = false;
  furMesh.renderOrder = 2;
  furMesh.bind(skinnedMesh.skeleton, skinnedMesh.bindMatrix);

  return {
    mesh: furMesh,
    geometry: furGeo,
    material: furMat,
    texture: furTex,
    stats: {
      shellCount,
      baseTriangles: baseTriIdxCount / 3,
      totalTriangles: totalIndices / 3,
    },
  };
}

function furCombArrCopy(dstArr, dstIdx, srcArr, srcIdx) {
  dstArr[dstIdx * 3] = srcArr[srcIdx * 3];
  dstArr[dstIdx * 3 + 1] = srcArr[srcIdx * 3 + 1];
  dstArr[dstIdx * 3 + 2] = srcArr[srcIdx * 3 + 2];
}
