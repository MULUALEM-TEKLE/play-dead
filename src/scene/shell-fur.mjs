// Bind-pose surface analysis and skinned winter coat for the close-up bear.
// Both the authored mask and the joint-based fallback use the same groom.

import * as THREE from 'three';
import { COAT, NECK } from './bear-skin.mjs';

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
 * Share the grooming direction across UV seams.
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
        // Only the front of the shoulders is visible in the close-up
        furMask *= smoothstep(zMinFilter - 0.05, zMinFilter + 0.07, wp.z);
      }

      // Map authored 0..1 coat ramp onto real winter brown bear coat depth:
      //   0.000 (nose, lips, lids) -> 0.0 mm (strictly bare!)
      //   0.055 (velvet muzzle)    -> ~6.8 mm (short crisp muzzle fur)
      //   0.155 (forehead/crown)   -> ~20 mm (plush winter brow & crown)
      //   0.260 (full cheeks)      -> ~27 mm (fluffy round brown bear cheeks)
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
      const orbit = smoothstep(0.013, 0.030, dEye + 0.0025*Math.sin(280*wp.x + 97*wp.y));
      furMask *= orbit;
      furLen = shaped * maxLengthM * orbit;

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
    if (hasAuthoredMask && isHeadMesh && dEye < 0.062) {
      const brow = smoothstep(0.062, 0.029, dEye);
      comb.addScaledVector(liveLeft, 0.93 * sideSign * brow)
          .addScaledVector(worldUp, brow * (0.53 - 0.85 * smoothstep(0,0.023,dyEye)));
    }
    if (hasAuthoredMask && !isHeadMesh) {
      // Heavier locks drape down the shoulder and flank. Short hair
      // on the toes grows towards the claws, following the wrist.
      const mantle = smoothstep(.32,.61,wp.y) * smoothstep(.36,.09,wp.z);
      comb.addScaledVector(worldUp, -mantle*(.74 + .18*Math.cos(71*wp.z - 37*wp.y)));
      if (wp.z > -.16 && wp.y < .21) {
        const cuff = smoothstep(.21,.07,wp.y);
        comb.addScaledVector(horizFwd, 1.71*cuff).addScaledVector(worldUp, -0.82*cuff);
        const tint = geo.attributes.color;
        if (tint && tint.getY(i) > .1 && tint.getY(i) < .90) {
          // The pad chart points outwards. Comb the short web hairs back
          // over the rolled edge, towards the sole-facing part of each pad.
          const u = (tint.getX(i) - .5) * Math.sign(wp.x);
          const v = tint.getZ(i) - .5;
          comb.set(-2.4 * u - 1.5 * v, -1, -2.4 * v + 1.5 * u + .16);
        }
      }
    }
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

// One five-vertex tapered ribbon per hair. The joint attributes carry
// interpolated skinning, so roots move with brows, cheeks and ears.
const STRAND_VERTEX = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
${NECK}
${COAT}
attribute vec3 aRoot;
attribute vec3 aNormal;
attribute vec3 aFlow;
attribute vec4 aStyle; // width, loft, shade, guard fraction
attribute vec3 aUV; // z: rise and fall of the lock
attribute vec4 aLock; // lean to the middle of the lock, rime
uniform float uPuff, uDensity, uSnowCling;
#ifdef BROWN_COAT
  uniform vec4 uSnowSkin;
#endif
uniform sampler2D uCoat;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFillDir;
uniform vec3 uFillColor;
uniform float uTime;
varying vec3 vColor;
varying float vSide;
varying float vAlpha;

void main() {
  #include <skinbase_vertex>
  mat4 skin = bindMatrixInverse * (boneMatX * skinWeight.x + boneMatY * skinWeight.y +
                                  boneMatZ * skinWeight.z + boneMatW * skinWeight.w) * bindMatrix;
  mat4 world = modelMatrix * skin;
  vec3 root = (world * vec4(aRoot, 1.)).xyz;
  vec3 view = normalize(cameraPosition - root);
  vec3 N = normalize(mat3(world) * aNormal);
  float facing = dot(N, view);
  // Behind the horizon only long hair still shows over the edge.
  if (facing < -0.20 - 9. * length(aFlow)) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }
  vec4 seen = projectionMatrix * viewMatrix * vec4(root, 1.);
  if (seen.w < 0.02 || max(abs(seen.x), abs(seen.y)) > seen.w + 0.16) {
    gl_Position = vec4(2., 2., 2., 1.);
    return;
  }

  float t = position.y;
  float guard = aStyle.w;
  float len = length(aFlow);
  vec3 flow = normalize(mat3(world) * aFlow);
  float locks = aUV.z;
  float wave = sin(dot(aRoot, vec3(34.,20.,30.)) + uTime*2.12);
  vec3 wind = vec3(0.039*wave + 0.10*locks,-0.27,0.) * smoothstep(0.006,0.034,len);
  float puff = uPuff * smoothstep(0.01,0.033,len);
  len *= 1. + 0.44*puff;
  vec3 lift = N * (aStyle.y + puff*0.62);
  vec3 curve = flow * 0.27 - lift * 0.44 + wind;
  vec3 tangent = flow * 0.59 + lift;
  vec3 strand = tangent + curve * t;
  vec3 right = normalize(cross(view, tangent + 2. * t * curve));
  vec3 P = root + len * (t * strand - N * 0.018);
  P += mat3(world) * aLock.xyz * 0.78 * t * sqrt(t);
  float halfWidth = aStyle.x * (1. - t * 0.64);
  #ifdef BROWN_COAT
    float web = (1. - smoothstep(.024,.056,aRoot.y)) * smoothstep(-.15,-.08,aRoot.z);
    if (aUV.x != -1.) halfWidth *= 1. - .49 * web;
  #endif
  float screen = length(cameraPosition - root) * 0.00089;
  P += right * position.x * max(halfWidth,screen);
  gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.);

  // Vary both the pigment and the amount of skylight penetrating each
  // lock. Only fine hairs seen against the sun transmit the bright rim.
  vec3 pigment = textureLod(uCoat, aUV.xy, 0.65).rgb;
  #ifdef BROWN_COAT
    pigment = neckCoat(aRoot, pigment);
  #endif
  // Soft clumped snow on the paws and lower legs: neighbouring strands share
  // a 3 cm clump, so the snow reads as white tufts, not single white hairs.
  // Full cover at the paw, clumps thinning up the leg, whitest at the tips.
  vec3 cell = floor(aRoot * 33.);
  float clump = fract(sin(dot(cell, vec3(127.1, 311.7, 74.7))) * 43758.5);
  float powder = uSnowCling;
  #ifdef BROWN_COAT
    vec2 pair = aRoot.z > -0.4 ? uSnowSkin.xy : uSnowSkin.zw;
    powder = aRoot.x > 0. ? pair.x : pair.y;
    pigment *= mix(vec3(0.38,0.32,0.28),vec3(1.),smoothstep(.027,.146,aRoot.y));
    pigment = mix(pigment, vec3(.049,.022,.009) * (.82 + .42 * clump), web);
    if (aUV.x == -1.) pigment = vec3(.066,.032,.015) * (.70 + .52 * clump);
  #endif
  float cover = 1. - smoothstep(0.02, 0.10 + 0.22 * powder, aRoot.y);
  float cling = powder * smoothstep(0.75 * clump, 0.75 * clump + 0.3, cover);
  float tipW = mix(0.6, 1., smoothstep(0.15, 0.85, t));
  pigment = mix(pigment, vec3(0.93, 0.95, 0.99), min(1., 1.25 * cling) * tipW);
  #ifdef BROWN_COAT
    pigment = coatPigment(pigment, aRoot, t * (0.62 + 0.75*guard) * (1. - min(1.,cling)));
    pigment = mix(pigment, vec3(0.40,0.42,0.45), aLock.w * t*t);
  #endif
  float sunSide = dot(N, uSunDir);
  float reach = sunAt(root + N * 0.022 + vec3(fract(aRoot*4391.) - 0.5) * 0.016);
  float sun = smoothstep(-0.12,0.92,sunSide) * reach;
  float shade = mix(0.10,1.14,pow(t,0.8)) * aStyle.z * (1. - min(1.,length(aLock.xyz)*78.) * mix(0.62,0.22,t));
  vec3 tips = mix(vec3(1.), vec3(1.10,1.05,0.98), t);
  vec3 diffuse = coatLight(N, uFillDir, uFillColor) + uSunColor*(0.50 * sun);
  vec3 axis = normalize(strand);
  // Each hair is a fine cylinder. The open sky draws a cool line along it.
  float g = dot(normalize(view + vec3(-0.15,0.95,-0.1)), axis);
  float sheen = pow(max(0., 1. - g*g), 26.) * smoothstep(-0.5,0.8,N.y) * t * (0.55 + 0.9*guard);
  float h = dot(normalize(view + uSunDir), axis);
  float silk = pow(max(0., 1. - h*h), 16.) * sun * 0.033;
  float edge = (1. - smoothstep(-0.12,0.57,facing)) * smoothstep(-0.3,0.5,sunSide);
  float forwardScatter = exp(-6.0 * length(-view - uSunDir));
  float scatter = edge * (0.57 + guard*1.35) * (0.28 + 1.4*t) * (1. + 8.4*forwardScatter);
  scatter += 0.65 * forwardScatter * (0.12 + t) * (1. - smoothstep(0.22,0.98,facing));
  #ifdef BROWN_COAT
    // The chin occludes most backlight on the throat underneath.
    scatter *= 1. - .80*smoothstep(.14,.28,aRoot.z)*(1.-smoothstep(.34,.54,aRoot.z))
      *smoothstep(.39,.55,aRoot.y)*(1.-smoothstep(.67,.75,aRoot.y));
    // In the recess behind the pad, the sole blocks transmitted sun.
    shade += .21 * (1. - t) * web;
    if (aUV.x == -1.) {
      scatter *= .085;
      silk *= .21;
    }
  #endif
  scatter *= 0.25 + 0.75*reach;
  vColor = pigment * diffuse * shade * tips + vec3(0.036,0.045,0.062) * sheen * aStyle.z +
           uSunColor * (silk + scatter) * aStyle.z * vec3(0.92,0.66,0.38);
  vSide = position.x;
  vAlpha = min(halfWidth/(screen*uDensity), 1.) * (0.82 - t*0.39) * smoothstep(0.00025,0.003,len);
}
`;

const STRAND_FRAGMENT = /* glsl */ `
varying vec3 vColor;
varying float vSide;
varying float vAlpha;
void main() {
  float alpha = vAlpha * (1.0 - smoothstep(0.23, 1., abs(vSide)));
  gl_FragColor = vec4(vColor, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Distribute roots by triangle area rather than UV density or vertex count.
// This also avoids rows of dots where the atlas changes scale at a seam.
// Winter hair hangs in uneven locks. Damp tips cling together: each hair leans
// to the middle of its lock. The short face keeps its nap. Changes flow.
function hang(root, normal, flow, brown) {
  const { sin, floor, abs } = Math;
  const fract = v => v - floor(v);
  const { x, y, z } = root;
  const locks = sin(x*61 + 2*sin(y*37)) * sin(y*53 - z*47);
  let len = flow.length();
  const start = len;
  // A deep ruff frames the face from the brow to the throat. The ears are fuzzy.
  const crown = brown ? smoothstep(0.525,0.40,z) * smoothstep(0.16,0.29,z) * smoothstep(0.52,0.62,y) : 0;
  const ear = brown && abs(x-0.014) > 0.09 && z > 0.28 ? smoothstep(0.885,0.93,y) : 0;
  const chin = brown ? smoothstep(0.672,0.655,y) * smoothstep(0.50,0.55,z) : 0;
  len += (crown * (0.0105 + 0.006*locks) + ear*0.0075 + chin*0.0055) * smoothstep(0.0008,0.003,len);
  const longer = smoothstep(0.010,0.030,len);
  len *= 1 + longer * (0.24 + 0.30*locks);
  flow.multiplyScalar(len/start);
  const at = [x*58 + 0.35*sin(y*93), y*58 + 0.35*sin(z*93), z*58 + 0.35*sin(x*93)];
  const lock = at.map(floor), clumped = smoothstep(0.006,0.016,len);
  const pull = new THREE.Vector3(...lock.map((c,i) =>
    (c + 0.25 + 0.5*fract(sin(c*[12.99,78.23,37.7][i] + lock[(i+1)%3]*4.1)*437.5) - at[i]) / 58));
  pull.addScaledVector(normal,-pull.dot(normal)).multiplyScalar(clumped);
  // Breath and powder freeze on the outer tips of the ruff and the back.
  const rime = 0.42*clumped*smoothstep(0.35, 1.1, 0.55*locks + 0.35*crown
    + 0.55*fract(sin(lock[0]*7.1 + lock[1]*3.7 + lock[2]*9.3)*91.7));
  return { locks, pull, rime, shade: 1 + 0.20*locks*longer };
}

export function buildBearStrands(source, analysis, shared, { isHeadMesh, rootsPerM2, singleTriangle = false, widthScale = 1, puff = {value:0} }) {
  const geo = source.geometry;
  const { position, skinIndex, skinWeight, uv } = geo.attributes;
  const { outerSkin, weldedNormals, furCombArr, furParamsArr } = analysis;
  let seed = isHeadMesh ? 9823 : 6313;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const tmp = new THREE.Vector3();
  const root = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const flow = new THREE.Vector3();
  const side = new THREE.Vector3();
  const corners = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const ids = [0, 0, 0], bary = [0, 0, 0];
  const weights = new Float32Array(source.skeleton.bones.length);
  const joints = [];
  const attr = { aRoot: [], aNormal: [], aFlow: [], aStyle: [], aUV: [], aLock: [], skinIndex: [], skinWeight: [] };
  let baseTriangles = 0;

  function sample(arr, stride, ch) {
    return arr[ids[0]*stride+ch]*bary[0] + arr[ids[1]*stride+ch]*bary[1] + arr[ids[2]*stride+ch]*bary[2];
  }

  function attach() {
    for (let j = 0; j < 3; j++) {
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.getComponent(ids[j], k) * bary[j];
        if (w <= 0) continue;
        const joint = skinIndex.getComponent(ids[j], k);
        if (!weights[joint]) joints.push(joint);
        weights[joint] += w;
      }
    }
    if (joints.length > 4) joints.sort((a,b) => weights[b] - weights[a]);
    let total = 0;
    for (let k = 0; k < 4; k++) total += weights[joints[k]] || 0;
    for (let k = 0; k < 4; k++) {
      attr.skinIndex.push(joints[k] || 0);
      attr.skinWeight.push((weights[joints[k]] || 0) / total);
    }
    for (const j of joints) weights[j] = 0;
    joints.length = 0;
  }

  const count = geo.index?.count ?? position.count;
  for (let i = 0; i < count; i += 3) {
    for (let j = 0; j < 3; j++) {
      ids[j] = geo.index ? geo.index.getX(i+j) : i+j;
      corners[j].fromBufferAttribute(position, ids[j]);
    }
    // The authored toe webs are separate islands in the opaque body batch.
    // Their fur mask stops at the pad rims and excludes horn entirely.
    if (!ids.some(id => (outerSkin[id] || (rootsPerM2 == null && analysis.hasAuthoredMask))
        && furParamsArr[id*4] > 0.01)) continue;
    baseTriangles++;
    const [a,b,c] = corners;
    const area = tmp.subVectors(b,a).cross(side.subVectors(c,a)).length() * 0.5;
    const z = (a.z + b.z + c.z) / 3;
    const face = THREE.MathUtils.smoothstep(z, 0.36, 0.57);
    const y = (a.y + b.y + c.y) / 3;
    const neck = rootsPerM2 != null || !analysis.hasAuthoredMask ? Number(isHeadMesh)
      : smoothstep(0.13,0.43,z) * smoothstep(0.4,0.56,y);
    // Reallocate body roots to the leading paw and its wrist transition.
    const wrist = z > -0.15 ? smoothstep(0.22,0.075,y) : 0;
    const padRim = rootsPerM2 == null && analysis.hasAuthoredMask && !isHeadMesh
      && wrist > 0 && geo.attributes.color.getY(ids[0]) < .90;
    const density = padRim ? 98000 + 250000 * smoothstep(.026,.011,y)
      : rootsPerM2 ?? (24800 + 94000 * wrist + 256000 * neck + 853000 * face);
    const roots = Math.floor(area * density + random());
    for (let j = 0; j < roots; j++) {
      const u = Math.sqrt(random());
      bary[0] = 1-u;
      bary[1] = random()*u;
      bary[2] = u-bary[1];
      const mask = sample(furParamsArr, 4, 0);
      const length = sample(furParamsArr, 4, 1);
      if (mask < random() || length < 0.00075) continue;
      root.copy(a).multiplyScalar(bary[0]).addScaledVector(b,bary[1]).addScaledVector(c,bary[2]);
      normal.set(sample(weldedNormals,3,0),sample(weldedNormals,3,1),sample(weldedNormals,3,2)).normalize();
      flow.set(sample(furCombArr,3,0),sample(furCombArr,3,1),sample(furCombArr,3,2));
      flow.addScaledVector(normal, -normal.dot(flow)).normalize();
      side.crossVectors(normal,flow);
      const { x,y,z } = root;
      const lock = Math.sin(420*x + 249*y + 275*z + 1.5*Math.cos(y*162-z*199));
      const curl = Math.sin(203*x - 292*y + 98*z + 1.4*Math.sin(z*109+x*165));
      const mantle = rootsPerM2 == null && analysis.hasAuthoredMask
        ? smoothstep(.29,.64,y) * smoothstep(.36,.10,z) : 0;
      const group = mantle * Math.sin(93*z - 57*y + 1.7*Math.sin(31*x + 36*y)) * Math.cos(67*x + 27*z);
      const guard = random() < (0.075 + 0.086*mantle) * sample(furParamsArr,4,3) ? 1 : 0;
      const len = length * (0.57 + 0.38*random() + 0.16*curl + 0.59*guard + 0.12*mantle + 0.19*group);
      const scatter = 0.27*lock + 0.24*curl + (random()-0.5)*(0.36 + guard*0.4);
      flow.addScaledVector(side, scatter).normalize().multiplyScalar(len);
      const frosted = sample(furParamsArr,4,2);
      const shade = (0.65 + 0.78*random() + 0.12*lock + 0.24*group - 0.11*mantle)
        * (1 + (0.21 + 0.45*frosted + 0.68*mantle)*guard);
      const loft = 0.44 + 0.28*random() + 0.11*curl + 0.34*guard;
      const width = (0.00024 + 0.00016*random()) * (1.9 - neck*(0.67+0.48*face)) * (1 - 0.26*guard);
      const lean = hang(root, normal, flow, rootsPerM2 == null && analysis.hasAuthoredMask);
      attr.aRoot.push(x,y,z);
      attr.aNormal.push(normal.x,normal.y,normal.z);
      attr.aFlow.push(flow.x,flow.y,flow.z);
      attr.aStyle.push(width * widthScale * (padRim ? .53 : 1), padRim ? loft * .61 : loft, shade * lean.shade, guard);
      attr.aUV.push(padRim ? -1 : sample(uv.array,2,0),sample(uv.array,2,1),lean.locks);
      attr.aLock.push(...lean.pull,lean.rime);
      attach();
    }
  }

  const geometry = new THREE.InstancedBufferGeometry();
  const blade = singleTriangle ? [-1,0,0, 1,0,0, 0,1,0] : [
    -1,0,0, 1,0,0, -1,0.57,0, 1,0.57,0, 0,1,0,
  ];
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(blade, 3));
  // The last triangle alone is a straight hair, for a coat that is far or out of focus.
  geometry.setIndex(singleTriangle ? [0,1,2] : [0,1,2, 1,3,2, 2,3,4, 0,1,4]);
  geometry.setDrawRange(0, singleTriangle ? 3 : 9);
  const strands = attr.aRoot.length / 3;
  const sizes = { aRoot: 3, aNormal: 3, aFlow: 3, aStyle: 4, aUV: 3, aLock: 4, skinIndex: 4, skinWeight: 4 };
  for (const [name, values] of Object.entries(attr)) {
    const ArrayType = name === 'skinIndex' ? Uint16Array : Float32Array;
    // Each of the 16 groups covers the entire coat. At long range the
    // renderer can submit just the first few groups and keep the silhouette.
    const n = sizes[name], data = new ArrayType(values.length);
    let at = 0;
    for (let band=0; band<16; band++) {
      for (let i=band*n;i<values.length;i+=16*n) {
        for (let j=0;j<n;j++) data[at++] = values[i+j];
      }
    }
    geometry.setAttribute(name, new THREE.InstancedBufferAttribute(data,n));
  }
  geometry.instanceCount = strands;

  const material = new THREE.ShaderMaterial({
    defines: rootsPerM2 == null && analysis.hasAuthoredMask ? { BROWN_COAT:1 } : {},
    vertexShader: STRAND_VERTEX,
    fragmentShader: STRAND_FRAGMENT,
    uniforms: {
      uCoat: { value: source.material.map },
      uPuff: puff,
      uDensity: { value: 1 },
      uTime: shared.uTime,
      uSunDir: shared.uSunDir,
      uSunColor: shared.uSunColor,
      uFillDir: shared.uFillDir,
      uFillColor: shared.uFillColor,
      uSunMap: shared.uSunMap ?? { value: null },
      uSunMatrix: shared.uSunMatrix ?? { value: new THREE.Matrix4() },
      uSnowCling: shared.uSnowCling ?? { value: 0 },
      uSnowSkin: shared.uSnowSkin ?? { value: new THREE.Vector4(0,0,0,0) },
    },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
  });
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = 'Strands_' + source.name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.bind(source.skeleton, source.bindMatrix);
  return {
    mesh, geometry, material,
    stats: {
      coatName: source.name,
      strands,
      baseTriangles,
      totalTriangles: strands * geometry.drawRange.count / 3,
      authoredMask: analysis.hasAuthoredMask,
    },
  };
}
