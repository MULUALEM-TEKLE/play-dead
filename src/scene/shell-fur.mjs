/**
 * Model-agnostic skinned shell-fur and close-up brown-bear surface shaders.
 *
 * Works with ANY rigged bear GLB described in `bear-rig-table.mjs`:
 *   - Reads authored fur-length mask (`COLOR_0.w` per bear.md, or custom
 *     attribute) directly when present; falls back cleanly to joint/landmark
 *     masks on raw meshes.
 *   - Keeps coat materials opaque at zero fur (`mat.vertexColors = false`).
 *   - Strictly zero fur on nose leather, lips/mouth rims, eyelids, and eyes.
 *   - Short velvet fur on the muzzle, plush winter fur on forehead/ears/cheeks,
 *     long shaggy winter coat on the neck and shoulders.
 *   - Renders stacked alpha-blended shells in ONE skinned draw call per coat
 *     mesh, with true linear sRGB albedo sampling (no double gamma!), warm
 *     chestnut-honey brown coat, glowing golden-amber backlit silhouette rim,
 *     cool blue snow bounce fill, and crisp winter snow grains caught in tips.
 *   - Upgrades base coat material with damp dark pebbled leather rhinarium
 *     micro-bumps and sharp wet highlights, plus matte non-plastic fur roots.
 */

import * as THREE from 'three';

function clamp01(x) {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function smoothstep(edge0, edge1, x) {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function makeNameSet(names = []) {
  const set = new Set();
  for (const n of names) {
    set.add(n);
    set.add(n.toLowerCase());
  }
  return set;
}

function hasBoneName(set, name) {
  return Boolean(name && (set.has(name) || set.has(name.toLowerCase())));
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
    const key = `${Math.round(pos.getX(i) * 5000)},${Math.round(pos.getY(i) * 5000)},${Math.round(pos.getZ(i) * 5000)}`;
    const prev = spatialMap.get(key);
    if (prev !== undefined) unite(prev, i);
    else spatialMap.set(key, i);
  }

  if (idx) {
    for (let t = 0; t < idx.count; t += 3) {
      const a = idx.getX(t);
      const b = idx.getX(t + 1);
      const c = idx.getX(t + 2);
      unite(a, b);
      unite(b, c);
    }
  } else {
    for (let t = 0; t < count; t += 3) {
      unite(t, t + 1);
      unite(t + 1, t + 2);
    }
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

/**
 * Weld vertex normals across UV seams so shell extrusion is 100% watertight
 * with zero cracking along seams.
 */
function computeWeldedNormals(geometry) {
  const pos = geometry.attributes.position;
  if (!geometry.attributes.normal) {
    geometry.computeVertexNormals();
  }
  const nrm = geometry.attributes.normal;
  const count = pos.count;

  const accum = new Map();
  const keys = new Array(count);
  for (let i = 0; i < count; i += 1) {
    const key = `${Math.round(pos.getX(i) * 5000)},${Math.round(pos.getY(i) * 5000)},${Math.round(pos.getZ(i) * 5000)}`;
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

function findNearestVertex(restPosArr, count, target) {
  let bestIdx = 0;
  let bestD2 = Infinity;
  const tx = target.x;
  const ty = target.y;
  const tz = target.z;
  for (let i = 0; i < count; i += 1) {
    const dx = restPosArr[i * 3] - tx;
    const dy = restPosArr[i * 3 + 1] - ty;
    const dz = restPosArr[i * 3 + 2] - tz;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function readAuthoredFurValue(geo, furMaskCfg, i) {
  if (furMaskCfg?.customAttribute && geo.attributes[furMaskCfg.customAttribute]) {
    return clamp01(geo.attributes[furMaskCfg.customAttribute].getX(i));
  }
  const col = geo.attributes.color;
  if (!col || !furMaskCfg?.vertexColorChannel) return null;
  const ch = furMaskCfg.vertexColorChannel;
  if (ch === 'w' && col.itemSize >= 4) return clamp01(col.getW(i));
  if (ch === 'r') return clamp01(col.getX(i));
  if (ch === 'g') return clamp01(col.getY(i));
  if (ch === 'b') return clamp01(col.getZ(i));
  return null;
}

/**
 * Analyze a coat SkinnedMesh (`HeadCoat`, `BodyCoat`, or single-mesh bear) in
 * rest pose. Uses authored fur-length mask (`COLOR_0.w`) when present, and
 * falls back seamlessly to joint/landmark rules on raw models.
 */
export function analyzeBearSurface(skinnedMesh, rig, options = {}) {
  const geo = skinnedMesh.geometry;
  const pos = geo.attributes.position;
  const jnt = geo.attributes.skinIndex;
  const wgt = geo.attributes.skinWeight;
  const skel = skinnedMesh.skeleton;
  const count = pos.count;
  const profile = rig.profile;
  const maxLengthM = options.maxLengthM ?? profile.furMask?.maxFurLengthM ?? 0.044;
  const zMinFilter = options.zMinFilter ?? null;
  const isHeadMesh = options.isHeadMesh ?? true;

  skinnedMesh.updateMatrixWorld(true);
  const outerSkin = findOuterSkinMask(geo);
  const weldedNormals = computeWeldedNormals(geo);

  const headFurSet = makeNameSet(profile.joints.headFurZones);
  const collarFurSet = makeNameSet(profile.joints.collarFurZones);
  const neckLongSet = makeNameSet(profile.joints.neckLongZones);
  const bareSet = makeNameSet(profile.joints.bareNoFurZones);
  const earSet = makeNameSet([...(profile.joints.earLeft || []), ...(profile.joints.earRight || [])]);
  const jawSet = makeNameSet(profile.joints.jaw || []);

  // Pre-compute rest-pose world positions for every vertex once
  const restPosArr = new Float32Array(count * 3);
  const vTmp = new THREE.Vector3();
  for (let i = 0; i < count; i += 1) {
    vTmp.fromBufferAttribute(pos, i);
    skinnedMesh.applyBoneTransform(i, vTmp);
    vTmp.applyMatrix4(skinnedMesh.matrixWorld);
    restPosArr[i * 3] = vTmp.x;
    restPosArr[i * 3 + 1] = vTmp.y;
    restPosArr[i * 3 + 2] = vTmp.z;
  }

  const boneWorldPos = (bone) => {
    if (!bone) return null;
    bone.updateWorldMatrix(true, false);
    return bone.getWorldPosition(new THREE.Vector3());
  };

  const lm = profile.landmarks;
  const headPos = boneWorldPos(rig.bones.head) || new THREE.Vector3(0, 0.74, 0.51);
  const faceFwd = new THREE.Vector3(...(profile.faceForward || [0, 0, 1])).normalize();
  const worldUp = new THREE.Vector3(0, 1, 0);
  const faceLeft = new THREE.Vector3().crossVectors(worldUp, faceFwd).normalize();

  const eyeLCenter =
    boneWorldPos(rig.bones.eyeLeft) ||
    (lm?.eyeLeft ? new THREE.Vector3(...lm.eyeLeft) : headPos.clone().add(new THREE.Vector3(0.064, 0.083, 0.015)));
  const eyeRCenter =
    boneWorldPos(rig.bones.eyeRight) ||
    (lm?.eyeRight ? new THREE.Vector3(...lm.eyeRight) : headPos.clone().add(new THREE.Vector3(-0.056, 0.084, 0.017)));
  const eyeMid = eyeLCenter.clone().add(eyeRCenter).multiplyScalar(0.5);
  const eyeRadius = lm?.eyeRadius ?? 0.0155;

  const nostrilLCenter =
    boneWorldPos(rig.bones.nostrilLeft) ||
    (lm?.nostrilLeft ? new THREE.Vector3(...lm.nostrilLeft) : headPos.clone().add(new THREE.Vector3(0.023, -0.012, 0.147)));
  const nostrilRCenter =
    boneWorldPos(rig.bones.nostrilRight) ||
    (lm?.nostrilRight ? new THREE.Vector3(...lm.nostrilRight) : headPos.clone().add(new THREE.Vector3(-0.012, -0.012, 0.148)));

  const noseTipCenter =
    boneWorldPos(rig.bones.nose) ||
    (lm?.noseCenter
      ? new THREE.Vector3(...lm.noseCenter)
      : nostrilLCenter.clone().add(nostrilRCenter).multiplyScalar(0.5).addScaledVector(faceFwd, 0.014));
  const noseHalf = lm?.noseHalfSize ? new THREE.Vector3(...lm.noseHalfSize) : new THREE.Vector3(0.050, 0.036, 0.032);

  const earLCenter =
    boneWorldPos(rig.bones.earLeft?.[0]) ||
    (lm?.earLeft ? new THREE.Vector3(...lm.earLeft) : headPos.clone().add(new THREE.Vector3(0.13, 0.18, -0.13)));
  const earRCenter =
    boneWorldPos(rig.bones.earRight?.[0]) ||
    (lm?.earRight ? new THREE.Vector3(...lm.earRight) : headPos.clone().add(new THREE.Vector3(-0.12, 0.18, -0.12)));
  const earRadius = lm?.earRadius ?? 0.075;

  const liveLeft = eyeLCenter.clone().sub(eyeRCenter).normalize();
  const eyeToNose = noseTipCenter.clone().sub(eyeMid);
  const horizFwd = eyeToNose.clone().addScaledVector(worldUp, -eyeToNose.dot(worldUp));
  if (horizFwd.lengthSq() < 1e-4) horizFwd.copy(faceFwd);
  horizFwd.normalize();
  const snoutLen = Math.max(0.10, eyeToNose.dot(horizFwd));

  const hasAuthoredMask = readAuthoredFurValue(geo, profile.furMask, 0) !== null;

  const surfaceZoneArr = new Float32Array(count * 4); // x: noseMask, y: eyeMask, z: eyeWetRimMask, w: furBaseMask
  const furParamsArr = new Float32Array(count * 4); // x: furMask, y: furLenMeters, z: frostMask, w: guardWeight
  const furCombArr = new Float32Array(count * 3);

  const wp = new THREE.Vector3();
  const wn = new THREE.Vector3();
  const relEye = new THREE.Vector3();
  const relHead = new THREE.Vector3();
  const comb = new THREE.Vector3();

  const rearCutoff = lm?.furRearCutoffForward ?? -0.26;
  const noseFwd = noseTipCenter.clone().sub(eyeMid).dot(horizFwd);

  for (let i = 0; i < count; i += 1) {
    wp.set(restPosArr[i * 3], restPosArr[i * 3 + 1], restPosArr[i * 3 + 2]);
    wn.set(weldedNormals[i * 3], weldedNormals[i * 3 + 1], weldedNormals[i * 3 + 2]).normalize();

    let wHeadFur = 0;
    let wCollar = 0;
    let wNeckLong = 0;
    let wBare = 0;
    let wEarBone = 0;
    let wJawBone = 0;

    for (let k = 0; k < 4; k += 1) {
      const w = wgt.getComponent(i, k);
      if (w <= 0.0001) continue;
      const bn = skel.bones[jnt.getComponent(i, k)]?.name || '';
      if (hasBoneName(headFurSet, bn)) wHeadFur += w;
      if (hasBoneName(collarFurSet, bn)) wCollar += w;
      if (hasBoneName(neckLongSet, bn)) wNeckLong += w;
      if (hasBoneName(bareSet, bn)) wBare += w;
      if (hasBoneName(earSet, bn)) wEarBone += w;
      if (hasBoneName(jawSet, bn)) wJawBone += w;
    }

    const isOuter = outerSkin[i] === 1;
    relEye.subVectors(wp, eyeMid);
    relHead.subVectors(wp, headPos);

    const sideCoord = relEye.dot(liveLeft);
    const absSide = Math.abs(sideCoord);
    const fwdFromEyes = relEye.dot(horizFwd);
    const fwdFromHead = relHead.dot(horizFwd);
    const dyEye = wp.y - eyeMid.y;

    const dEye = Math.min(wp.distanceTo(eyeLCenter), wp.distanceTo(eyeRCenter));
    const dEar = Math.min(wp.distanceTo(earLCenter), wp.distanceTo(earRCenter));
    const earGeo = smoothstep(earRadius * 1.15, earRadius * 0.45, dEar) * smoothstep(eyeMid.y + 0.04, eyeMid.y + 0.10, wp.y);
    const earFactor = clamp01(Math.max(wEarBone, earGeo));

    const authored = hasAuthoredMask ? readAuthoredFurValue(geo, profile.furMask, i) : null;

    let furMask = 0;
    let furLen = 0;
    let noseMask = 0;
    let eyeMask = 0;
    let eyeWetRimMask = 0;

    if (authored !== null) {
      // --- Authored fur-length mask path (e.g. game/bear.glb COLOR_0.w!) ---
      // Strictly respect authored zero-fur bare areas (nose, lips, eyelids, pads, claws)
      furMask = smoothstep(0.012, 0.048, authored);
      if (zMinFilter !== null) {
        // Soft shoulder fade on BodyCoat so we never waste shells on the unseen rump
        furMask *= smoothstep(zMinFilter - 0.05, zMinFilter + 0.07, wp.z);
      }

      // Map authored 0..1 coat ramp onto real winter brown-bear coat depth:
      //   0.000 (nose, lips, lids) -> 0.0 mm (strictly bare!)
      //   0.055 (velvet muzzle)    -> ~6.8 mm (short crisp muzzle fur)
      //   0.155 (forehead/crown)   -> ~20 mm (plush winter brow & crown)
      //   0.260 (full cheeks)      -> ~27 mm (fluffy round brown-bear cheeks)
      //   0.350 (fuzzy ears)       -> ~28 mm (soft backlit winter ear halo)
      //   0.750..1.000 (neck/ruff) -> ~45..56 mm (long shaggy winter neck & shoulders)
      let shaped;
      if (authored <= 0.08) {
        shaped = (authored / 0.08) * 0.17;
      } else {
        shaped = 0.17 + Math.pow((authored - 0.08) / 0.92, 0.56) * 0.83;
      }
      // Keep fuzzy rounded ears lush without over-inflating ear thickness
      if (earFactor > 0.15) {
        shaped = Math.min(shaped, 0.54 + 0.08 * (1 - earFactor));
      }
      furLen = shaped * maxLengthM;

      // Exact bare nose leather on HeadCoat: authored bare skin (authored < 0.05) at snout tip!
      if (isHeadMesh) {
        const bareAtSnout =
          (1 - smoothstep(0.008, 0.045, authored)) *
          smoothstep((lm?.noseZMin ?? 0.630) - 0.006, (lm?.noseZMin ?? 0.630) + 0.010, wp.z) *
          smoothstep((lm?.noseYMin ?? 0.696) - 0.006, (lm?.noseYMin ?? 0.696) + 0.008, wp.y);
        noseMask = clamp01(bareAtSnout);

        // Dark wet ocular margin right around bare eye socket edges on HeadCoat
        const socketRim = (1 - smoothstep(0.02, 0.14, authored)) * smoothstep(eyeRadius * 1.85, eyeRadius * 1.05, dEye);
        eyeWetRimMask = clamp01(socketRim);
      }
    } else {
      // --- Procedural anatomical fallback path (raw models without authored mask) ---
      const nDx = (wp.x - noseTipCenter.x) / noseHalf.x;
      const nDy = (wp.y - noseTipCenter.y) / noseHalf.y;
      const nDz = (wp.z - noseTipCenter.z) / noseHalf.z;
      const noseEllip = Math.sqrt(nDx * nDx + nDy * nDy + nDz * nDz);
      const noseFrontGuard = smoothstep(noseFwd - 0.032, noseFwd - 0.012, fwdFromEyes);
      noseMask = isOuter ? clamp01(smoothstep(1.14, 0.78, noseEllip) * noseFrontGuard) : 0;

      const eyeInteriorGeo = smoothstep(eyeRadius * 0.96, eyeRadius * 0.56, dEye);
      eyeMask = rig.capabilities.hasRealEyes ? 0 : isOuter ? clamp01(eyeInteriorGeo) : 0;
      eyeWetRimMask = isOuter ? clamp01(smoothstep(eyeRadius * 1.55, eyeRadius * 0.92, dEye) * (1 - eyeMask * 0.85)) : 0;

      let lipMask = 0;
      if (lm?.mouth) {
        const m = lm.mouth;
        const mouthY = m.yBase + (wp.z - m.zRef) * m.slopeYPerZ;
        const dMouthY = Math.abs(wp.y - mouthY);
        const inMouthZ = smoothstep(m.zMin - 0.015, m.zMin + 0.015, wp.z) * smoothstep(m.zMax + 0.012, m.zMax - 0.012, wp.z);
        const inMouthW = smoothstep(m.halfWidth + 0.015, m.halfWidth - 0.018, Math.abs(wp.x - m.centerX));
        const mouthBand = smoothstep(m.bandHalfY + 0.010, m.bandHalfY * 0.35, dMouthY);
        lipMask = clamp01(inMouthZ * inMouthW * mouthBand);
      }

      const eyeClear = smoothstep(eyeRadius * 1.32, eyeRadius * 2.15, dEye);
      const noseClear = smoothstep(0.96, 1.34, noseEllip) * (1 - noseMask * 0.98);
      const lipClear = 1 - lipMask * 0.98;
      const collarSpatial =
        smoothstep(rearCutoff - 0.14, rearCutoff + 0.08, fwdFromHead) *
        smoothstep(eyeMid.y - 0.44, eyeMid.y - 0.24, wp.y);
      const headOrCollar = clamp01(wHeadFur + wCollar * collarSpatial);
      furMask = isOuter ? clamp01(headOrCollar * (1 - wBare * 1.6)) : 0;
      furMask *= eyeClear * noseClear * lipClear * smoothstep(rearCutoff - 0.16, rearCutoff + 0.05, fwdFromHead);

      const muzzleFactor = smoothstep(snoutLen * 0.22, snoutLen * 0.88, fwdFromEyes);
      const neckFactor = clamp01(
        Math.max(wNeckLong * 0.9, smoothstep(-0.02, -0.22, fwdFromHead)) * (1 - earFactor * 0.85),
      );
      const cheekFactor =
        smoothstep(0.075, 0.17, absSide) *
        smoothstep(0.06, -0.06, fwdFromEyes) *
        smoothstep(0.14, -0.08, dyEye);

      furLen = 0.022;
      furLen = furLen * (1 - muzzleFactor) + 0.0052 * muzzleFactor;
      furLen += cheekFactor * 0.012;
      furLen = furLen * (1 - neckFactor) + 0.044 * neckFactor;
      if (earFactor > 0.05) {
        furLen = furLen * (1 - earFactor) + 0.023 * earFactor;
      }
      furLen *= 0.24 + 0.76 * smoothstep(0.05, 0.55, furMask);
    }

    const neckFactor = clamp01(Math.max(wNeckLong * 0.85, smoothstep(0.018, 0.038, furLen)));
    const cheekFactor =
      smoothstep(0.070, 0.155, absSide) *
      smoothstep(0.06, -0.06, fwdFromEyes) *
      smoothstep(0.12, -0.08, dyEye);

    // Snow grains caught in winter fur: snout bridge, brow, crown, upper ear rims, cheeks & collar ruff
    const upAndFront = smoothstep(-0.25, 0.50, wn.y * 0.78 + wn.dot(horizFwd) * 0.50);
    const frostMask = clamp01(
      upAndFront * (0.52 + 0.48 * smoothstep(-0.20, snoutLen, fwdFromEyes)) * smoothstep(0.08, 0.40, furMask),
    );
    const guardWeight = clamp01(0.32 + 0.48 * neckFactor + 0.28 * cheekFactor + 0.40 * earFactor);

    surfaceZoneArr[i * 4] = noseMask;
    surfaceZoneArr[i * 4 + 1] = eyeMask;
    surfaceZoneArr[i * 4 + 2] = eyeWetRimMask;
    surfaceZoneArr[i * 4 + 3] = furMask;

    furParamsArr[i * 4] = furMask;
    furParamsArr[i * 4 + 1] = furLen;
    furParamsArr[i * 4 + 2] = frostMask;
    furParamsArr[i * 4 + 3] = guardWeight;

    // Anatomical combing flow in the bear's OWN head basis:
    // sweeps backward from nose over brow & neck, fanning softly outward on cheeks & rounded ears
    const sideSign = sideCoord >= 0 ? 1 : -1;
    comb
      .copy(horizFwd)
      .multiplyScalar(-0.90 + 0.34 * earFactor)
      .addScaledVector(liveLeft, sideSign * (0.28 + 0.34 * cheekFactor + 0.42 * earFactor))
      .addScaledVector(worldUp, -0.10 - 0.24 * neckFactor + 0.34 * earFactor - 0.10 * smoothstep(0.02, -0.12, dyEye));
    const dotN = comb.dot(wn);
    comb.addScaledVector(wn, -dotN);
    if (comb.lengthSq() < 1e-5) comb.copy(horizFwd).negate();
    comb.normalize();

    furCombArr[i * 3] = comb.x;
    furCombArr[i * 3 + 1] = comb.y;
    furCombArr[i * 3 + 2] = comb.z;
  }

  const anchorVertices = {
    eyeLeft: findNearestVertex(restPosArr, count, eyeLCenter),
    eyeRight: findNearestVertex(restPosArr, count, eyeRCenter),
    noseTip: findNearestVertex(restPosArr, count, noseTipCenter),
    nostrilLeft: findNearestVertex(restPosArr, count, nostrilLCenter),
    nostrilRight: findNearestVertex(restPosArr, count, nostrilRCenter),
  };

  return {
    outerSkin,
    weldedNormals,
    restPosArr,
    surfaceZoneArr,
    furParamsArr,
    furCombArr,
    hasAuthoredMask,
    anchorVertices,
    landmarks: {
      eyeLCenter,
      eyeRCenter,
      eyeMid,
      eyeRadius,
      noseTipCenter,
      nostrilLCenter,
      nostrilRCenter,
      earLCenter,
      earRCenter,
      headPos,
      liveLeft,
      horizFwd,
    },
  };
}

/**
 * Upgrade a coat base material (`Head` or `Body`) for close-up inspection:
 *   - Keeps coat strictly OPAQUE at zero fur (`vertexColors = false`, `transparent = false`)
 *   - Warm non-plastic matte fur undercoat beneath shells
 *   - Damp dark charcoal-black pebbled leather nose with crisp wet specular highlights
 *   - Dark damp ocular rim around eye sockets
 */
export function enhanceBearBaseMaterial(skinnedMesh, analysis, sharedUniforms, options = {}) {
  const geo = skinnedMesh.geometry;
  geo.setAttribute('aSurfaceZone', new THREE.BufferAttribute(analysis.surfaceZoneArr, 4));
  geo.setAttribute('aRestPos', new THREE.BufferAttribute(analysis.restPosArr, 3));

  const hasRealEyes = Boolean(options.hasRealEyes);
  const mat = skinnedMesh.material;
  mat.transparent = false;
  mat.alphaTest = 0;
  mat.vertexColors = false; // CRITICAL per bear.md: COLOR_0 alpha is fur length, NOT material opacity!
  mat.metalness = 0.0;
  mat.roughness = 0.92;
  if ('specularIntensity' in mat) {
    mat.specularIntensity = 0.05;
  }
  mat.envMapIntensity = 0.22;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = sharedUniforms.uSunDir;
    shader.uniforms.uSunColor = sharedUniforms.uSunColor;
    shader.uniforms.uFillDir = sharedUniforms.uFillDir;
    shader.uniforms.uFillColor = sharedUniforms.uFillColor;
    shader.uniforms.uHasRealEyes = { value: hasRealEyes ? 1.0 : 0.0 };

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
        uniform float uHasRealEyes;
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
          return pow(clamp(1.0 - minD * 1.38, 0.0, 1.0), 1.35);
        }

        float evalRhinarium(vec3 rp) {
          return noseDomeField(rp * 380.0) * 0.70 + noseDomeField(rp * 780.0) * 0.30;
        }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float bNose = vSurfaceZone.x;
        float bEye = vSurfaceZone.y;
        float bEyeRim = vSurfaceZone.z;
        float bFurBase = vSurfaceZone.w;

        // Warm deep undercoat beneath shell fur so brown-bear fur feels rich and plush
        diffuseColor.rgb *= mix(vec3(1.0), vec3(0.68, 0.63, 0.58), bFurBase);

        // Rich damp dark charcoal-black pebbled leather nose pad (never washed grey!)
        if (bNose > 0.01) {
          float pebble = evalRhinarium(vRestPos);
          vec3 wetLeather = mix(vec3(0.005, 0.005, 0.006), vec3(0.020, 0.018, 0.019), pebble);
          diffuseColor.rgb = mix(diffuseColor.rgb, wetLeather, bNose * 0.92);
        }

        // Dark wet ocular margin around eyelid rims
        if (bEyeRim > 0.01) {
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012, 0.010, 0.010), bEyeRim * 0.85);
        }

        if (bEye > 0.1 && uHasRealEyes < 0.5) {
          float eyeAmt = smoothstep(0.1, 0.65, bEye);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.76, 0.60, 0.45), eyeAmt * 0.60);
        }`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.92, vSurfaceZone.w * 0.85);
        if (vSurfaceZone.x > 0.01) {
          float pR = evalRhinarium(vRestPos);
          float noseRough = mix(0.28, 0.08, pR);
          roughnessFactor = mix(roughnessFactor, noseRough, vSurfaceZone.x);
        }
        if (vSurfaceZone.z > 0.01) {
          roughnessFactor = mix(roughnessFactor, 0.16, vSurfaceZone.z * 0.9);
        }`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        if (vSurfaceZone.x > 0.02) {
          float eps = 0.00050;
          float h0 = evalRhinarium(vRestPos);
          float hx = evalRhinarium(vRestPos + vec3(eps, 0.0, 0.0));
          float hy = evalRhinarium(vRestPos + vec3(0.0, eps, 0.0));
          float hz = evalRhinarium(vRestPos + vec3(0.0, 0.0, eps));
          vec3 gradObj = vec3(hx - h0, hy - h0, hz - h0) / eps;
          vec3 gradView = normalize(mat3(viewMatrix) * (gradObj * 0.00030) + vec3(1e-6)) * length(gradObj) * 0.00030;
          vec3 bumpTan = gradView - normal * dot(gradView, normal);
          normal = normalize(normal - bumpTan * vSurfaceZone.x * 1.40);
        }`,
      )
      .replace(
        '#include <dithering_fragment>',
        `// Sharp localized wet specular highlights on pebbled nose domes (no broad silvery wash!)
        if (vSurfaceZone.x > 0.02 || vSurfaceZone.z > 0.02) {
          vec3 Vw = normalize(cameraPosition - vWorldPosBear);
          vec3 Nw = normalize(transpose(mat3(viewMatrix)) * normal);

          if (vSurfaceZone.x > 0.02) {
            float pDome = evalRhinarium(vRestPos);
            float pSpec = mix(0.12, 1.30, pow(pDome, 1.4));
            vec3 Hsun = normalize(uSunDir + Vw);
            float ndhSun = max(dot(Nw, Hsun), 0.0);
            float wetSharp = pow(ndhSun, 260.0) * 2.1 + pow(ndhSun, 42.0) * 0.08;

            vec3 Hfill = normalize(uFillDir + Vw);
            float snowSheen = pow(max(dot(Nw, Hfill), 0.0), 64.0) * 0.22;

            vec3 Hsky = normalize(normalize(vec3(-0.14, 0.74, 0.65)) + Vw);
            float skyCatch = pow(max(dot(Nw, Hsky), 0.0), 110.0) * 0.68;

            vec3 reflDir = reflect(-Vw, Nw);
            vec3 envWet = mix(vec3(0.26, 0.40, 0.58), vec3(0.72, 0.82, 0.94), smoothstep(-0.1, 0.65, reflDir.y));
            float fresnel = pow(1.0 - max(dot(Nw, Vw), 0.0), 5.0);

            vec3 wetSpec = (uSunColor * wetSharp + uFillColor * snowSheen + vec3(0.84, 0.92, 1.0) * skyCatch) * pSpec;
            wetSpec += envWet * fresnel * 0.10 * pSpec;
            gl_FragColor.rgb += wetSpec * vSurfaceZone.x;
          }

          if (vSurfaceZone.z > 0.02) {
            float fresEye = pow(1.0 - max(dot(Nw, Vw), 0.0), 3.8);
            vec3 Hsky = normalize(normalize(vec3(-0.12, 0.72, 0.68)) + Vw);
            float lidGlint = pow(max(dot(Nw, Hsky), 0.0), 92.0) * 0.36;
            gl_FragColor.rgb += (vec3(0.72, 0.84, 0.98) * (fresEye * 0.18 + lidGlint)) * vSurfaceZone.z;
          }
        }
        #include <dithering_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => `play-dead-brown-bear-base-v2-${hasRealEyes ? 're' : 'pe'}-${skinnedMesh.name}`;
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
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec4 vFurParams;
varying float vShellT;

void main() {
  vUv = uv;
  vRestPos = aRestPos;
  vFurParams = aFurParams;
  vShellT = aShellT;

  vec3 objectNormal = aSmoothNormal;
  vec3 transformed = position;

  #include <skinbase_vertex>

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
  vec3 flutter = vec3(breeze * 0.00075, 0.0, breeze * 0.00045) * bend * smoothstep(0.015, 0.042, furLen);

  vec4 wp = modelMatrix * vec4(skinnedPos, 1.0);
  // Generous outward loft breaks up polygon silhouettes into plush fuzzy winter fur!
  float normalLoft = mix(0.86, 0.74, aFurParams.w);
  float combSweep = mix(0.38, 0.64, aFurParams.w);
  wp.xyz += worldN * (h * normalLoft) + gravityComb * (h * combSweep * (0.30 + 0.70 * bend)) + flutter;

  vWorldPos = wp.xyz;
  vWorldNormal = worldN;
  vWorldTangent = normalize(mix(worldN, gravityComb, 0.74));

  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

function createProceduralFurTexture(size = 512) {
  const data = new Uint8Array(size * size * 4);
  let seed = 31337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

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

  for (let i = 0; i < size * size; i += 1) {
    data[i * 4 + 2] = Math.floor(105 + rand() * 145);
  }

  // Fuller follicles resist mipmap darkening at grazing silhouette angles!
  splatDots(0, 26000, 1.9, 3.2, 0.48, 0.96, 1.05);
  splatDots(1, 11500, 1.7, 3.0, 0.56, 1.0, 1.22);
  splatDots(3, 640, 1.6, 3.4, 0.72, 1.0, 1.15);
  splatDots(3, 1700, 1.1, 2.0, 0.58, 0.98, 1.25);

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
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying vec3 vWorldTangent;
varying vec4 vFurParams;
varying float vShellT;

vec3 furHash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// Fast 1-cell analytic 3D snow-crystal dot field (zero mipmap blur at any distance or angle!)
float snowCrystalField(vec3 p, float scale, float radius, float chance) {
  vec3 sp = p * scale;
  vec3 ip = floor(sp);
  vec3 fp = fract(sp);
  vec3 h = furHash33(ip);
  if (h.z > chance) return 0.0;
  vec3 center = 0.22 + 0.56 * h;
  float d = length(fp - center);
  return smoothstep(radius, radius * 0.22, d);
}

void main() {
  float furMask = vFurParams.x;
  if (furMask < 0.04) discard;

  float frostMask = vFurParams.z;
  float guardW = vFurParams.w;
  float t = vShellT;

  vec3 N = normalize(vWorldNormal);
  vec3 T = normalize(vWorldTangent);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float ndv = max(dot(N, V), 0.0);

  // Fast 2-tap procedural fur-strand lookup with negative LOD bias so grazing
  // silhouette shells (ears, crown, cheeks, neck) stay lush and crisp!
  float maskHeight = smoothstep(0.03, 0.32, furMask);
  float furScale = mix(22.0, 14.0, guardW);

  vec4 clumpTex = texture2D(uFurTex, vUv * 4.2, -0.5);
  vec2 clumpShift = (clumpTex.rg - 0.5) * (0.004 + 0.009 * guardW) * (t * t);
  vec2 strandUv = vUv * furScale + clumpShift;

  vec4 f1 = texture2D(uFurTex, strandUv, -1.25);
  vec4 f2 = texture2D(uFurTex, strandUv * 1.63 + vec2(0.37, 0.61), -1.25);

  float silBoost = mix(1.0, 1.34, pow(1.0 - ndv, 1.8));
  float macroH = 0.80 + 0.24 * clumpTex.b;
  float hUnder = f1.r * 0.94 * maskHeight * macroH;
  float hGuard = max(f1.g, f2.g * 0.90) * 1.12 * silBoost * maskHeight * macroH;

  float covUnder = smoothstep(t - 0.07, t + 0.14, hUnder);
  float covGuard = smoothstep(t - 0.06, t + 0.13, hGuard);
  float density = max(covUnder * 0.92, covGuard);

  if (t < 0.12) {
    density = max(density, smoothstep(0.12, 0.02, t) * 0.80 * maskHeight);
  }

  // --- Crisp scattered winter snow grains & tiny frost crystals resting ON outer fur tips! ---
  float clumpZone = smoothstep(0.24, 0.72, clumpTex.b);
  float grainFine = snowCrystalField(vRestPos, 165.0, 0.40, 0.30);
  float grainClump = snowCrystalField(vRestPos + vec3(0.17, 0.31, 0.11), 105.0, 0.35, 0.22);
  float snowCryst = max(grainFine * (0.58 + 0.42 * clumpZone), grainClump * clumpZone);
  float snowShellBand = smoothstep(0.40, 0.70, t) * smoothstep(1.02, 0.80, t);
  float hairSupport = smoothstep(t - 0.24, t + 0.08, max(hUnder, hGuard));
  float snowCatch = clamp(snowCryst * frostMask * snowShellBand * hairSupport * uSnowAmount * 1.40, 0.0, 1.0);

  density = max(density, snowCatch * 0.92);
  if (density < 0.03) discard;

  // uAlbedoMap is uploaded as SRGB8_ALPHA8 in WebGL2 -> texture2D returns LINEAR RGB directly!
  vec3 texAlbedo = texture2D(uAlbedoMap, vUv).rgb;

  // Authentic brown-bear banded guard hairs: rich warm chestnut/umber roots,
  // honey-cinnamon body, subtle golden-grizzled outer tips
  float strandRand = mix(f1.b, f2.b, 0.45);
  float tipMask = smoothstep(0.32, 1.0, t);
  vec3 tipLift = mix(vec3(1.0), vec3(1.26, 1.13, 0.95), tipMask * (0.38 + 0.46 * guardW));
  vec3 baseCol = texAlbedo * mix(0.72, 1.24, strandRand) * tipLift;

  // Warm chocolate-umber root-to-tip self-shadowing
  vec3 rootAO = mix(vec3(0.24, 0.19, 0.15), vec3(1.0), pow(t, 0.56));

  // --- Hair lighting: soft wrap sun + BLAZING golden backlit silhouette halo + cool snow fill ---
  float ndlSun = dot(N, uSunDir);
  float wrapSun = clamp((ndlSun + 0.36) / 1.36, 0.0, 1.0);
  float sunShade = mix(wrapSun * 0.34, wrapSun, pow(t, 0.50));

  vec3 Hsun = normalize(uSunDir + V);
  float sinTH = sqrt(max(0.0, 1.0 - pow(dot(T, Hsun), 2.0)));
  float primarySpec = pow(sinTH, 70.0) * 0.095 * wrapSun * tipMask;
  float secondarySpec = pow(sinTH, 18.0) * 0.095 * tipMask;

  // Translucent golden-amber backlit silhouette rim from the low winter sun behind & to one side!
  float tightRim = pow(1.0 - ndv, 2.25);
  float sunBack = pow(clamp(dot(-V, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 1.15);
  float sunEdgeSide = smoothstep(-0.52, 0.42, ndlSun + 0.32);
  float furRimGlow = tightRim * (0.75 + 2.75 * sunBack) * sunEdgeSide * smoothstep(0.20, 0.92, t);
  vec3 warmRimTint = mix(vec3(1.0, 0.62, 0.22), vec3(1.0, 0.92, 0.62), tipMask);

  // Cool icy-blue winter snow-bounce fill from below
  float wrapFill = clamp((dot(N, uFillDir) + 0.68) / 1.68, 0.0, 1.0);
  vec3 Hfill = normalize(uFillDir + V);
  float sinTHFill = sqrt(max(0.0, 1.0 - pow(dot(T, Hfill), 2.0)));
  float fillSheen = pow(sinTHFill, 26.0) * 0.055 * wrapFill * tipMask;

  // Cool winter sky rim on shadow ear & cheek
  float sideRim = pow(1.0 - ndv, 2.8) * clamp(dot(N, uSideRimDir) * 0.5 + 0.5, 0.0, 1.0) * smoothstep(0.28, 0.94, t);

  vec3 hemiAmb = mix(uAmbientSnow, uAmbientSky, N.y * 0.5 + 0.5);

  vec3 lit = vec3(0.0);
  lit += baseCol * (uSunColor * sunShade * 0.50 + uFillColor * wrapFill * 0.78 + hemiAmb * 0.54) * rootAO;
  lit += uSunColor * (primarySpec * vec3(0.98, 0.92, 0.84) + secondarySpec * baseCol * 2.1);
  lit += uSunColor * warmRimTint * furRimGlow * (1.15 + 0.40 * guardW);
  lit += uFillColor * fillSheen;
  lit += uSideRimColor * sideRim * 0.42;

  if (snowCatch > 0.02) {
    vec3 snowCol =
      vec3(0.86, 0.93, 1.0) * (0.55 + 0.45 * wrapFill) +
      uFillColor * (0.28 + 0.36 * wrapFill) +
      uSunColor * (0.28 + 0.68 * wrapSun + 0.52 * furRimGlow);
    float sparkle = pow(max(dot(N, Hsun), 0.0), 46.0) * 1.20;
    snowCol += uSunColor * sparkle;
    lit = mix(lit, snowCol, snowCatch * 0.95);
  }

  float layerWeight = mix(0.88, 0.66, pow(t, 0.66));
  float alpha = clamp(density * layerWeight + snowCatch * 0.35, 0.0, 0.98);

  gl_FragColor = vec4(lit, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function buildBearShellFur(skinnedMesh, analysis, sharedUniforms, options = {}) {
  const shellCount = options.shellCount ?? 24;
  const furTex = options.sharedFurTex || createProceduralFurTexture(512);
  const ownsFurTex = !options.sharedFurTex;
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

  const triCount = srcIdx ? srcIdx.count : srcPos.count;
  for (let t = 0; t < triCount; t += 3) {
    const i0 = srcIdx ? srcIdx.getX(t) : t;
    const i1 = srcIdx ? srcIdx.getX(t + 1) : t + 1;
    const i2 = srcIdx ? srcIdx.getX(t + 2) : t + 2;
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
      const si = compactList[c];
      const dst = vBase + c;

      positions[dst * 3] = srcPos.getX(si);
      positions[dst * 3 + 1] = srcPos.getY(si);
      positions[dst * 3 + 2] = srcPos.getZ(si);

      uvs[dst * 2] = srcUv.getX(si);
      uvs[dst * 2 + 1] = srcUv.getY(si);

      for (let k = 0; k < 4; k += 1) {
        skinIndices[dst * 4 + k] = srcJnt.getComponent(si, k);
        skinWeights[dst * 4 + k] = srcWgt.getComponent(si, k);
      }

      smoothNormals[dst * 3] = analysis.weldedNormals[si * 3];
      smoothNormals[dst * 3 + 1] = analysis.weldedNormals[si * 3 + 1];
      smoothNormals[dst * 3 + 2] = analysis.weldedNormals[si * 3 + 2];

      restPositions[dst * 3] = analysis.restPosArr[si * 3];
      restPositions[dst * 3 + 1] = analysis.restPosArr[si * 3 + 1];
      restPositions[dst * 3 + 2] = analysis.restPosArr[si * 3 + 2];

      furParams[dst * 4] = analysis.furParamsArr[si * 4];
      furParams[dst * 4 + 1] = analysis.furParamsArr[si * 4 + 1];
      furParams[dst * 4 + 2] = analysis.furParamsArr[si * 4 + 2];
      furParams[dst * 4 + 3] = analysis.furParamsArr[si * 4 + 3];

      furCombs[dst * 3] = analysis.furCombArr[si * 3];
      furCombs[dst * 3 + 1] = analysis.furCombArr[si * 3 + 1];
      furCombs[dst * 3 + 2] = analysis.furCombArr[si * 3 + 2];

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
  furMesh.name = `BearShellFur_${skinnedMesh.name || 'Coat'}`;
  furMesh.frustumCulled = false;
  furMesh.renderOrder = 2;
  furMesh.bind(skinnedMesh.skeleton, skinnedMesh.bindMatrix);

  return {
    mesh: furMesh,
    geometry: furGeo,
    material: furMat,
    texture: ownsFurTex ? furTex : null,
    sharedFurTex: furTex,
    stats: {
      coatName: skinnedMesh.name,
      shellCount,
      baseTriangles: baseTriIdxCount / 3,
      totalTriangles: totalIndices / 3,
      authoredMask: analysis.hasAuthoredMask,
    },
  };
}
