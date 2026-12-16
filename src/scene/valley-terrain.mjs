/**
 * Snow valley ground, soft wind drifts, riverbed pebbles, sculpted animal tracks,
 * and translucent river-bank shore ice for Play Dead (`--scene valley`).
 *
 * Snow & track crafting inspired by our Top Heavy snowfield.js & track.js.
 * Riverbed pebble and gravel textures: CC0 Poly Haven (via Sierra Water).
 */

import * as THREE from 'three';
import {
  VALLEY_BOUNDS,
  bankDistance,
  clamp,
  generateAnimalTracks,
  groundHeight,
  noise2D,
  riverCenter,
  riverHalfWidth,
  smoothstep,
} from './valley-geo.mjs';

function buildNonUniformCoords(lo, hi, focusLo, focusHi, fineStep, coarseStep) {
  const vals = [];
  let v = lo;
  while (v < hi - 1e-4) {
    vals.push(v);
    const inFocus = v >= focusLo && v <= focusHi;
    const nearFocus = v >= focusLo - 18 && v <= focusHi + 18;
    const step = inFocus ? fineStep : nearFocus ? (fineStep + coarseStep) * 0.45 : coarseStep;
    v += step;
  }
  vals.push(hi);
  return vals;
}

/**
 * Create the displaced valley terrain mesh with high resolution around the river
 * banks and snow clearing, plus custom PBR world-space snow/pebble shading.
 */
function buildTerrainMesh(sunDir, textures) {
  const xs = buildNonUniformCoords(-VALLEY_BOUNDS.xHalf, VALLEY_BOUNDS.xHalf, -22, 24, 0.55, 3.6);
  const zs = buildNonUniformCoords(VALLEY_BOUNDS.zMin, VALLEY_BOUNDS.zMax, -68, 30, 0.65, 3.4);

  const nx = xs.length;
  const nz = zs.length;
  const count = nx * nz;
  const positions = new Float32Array(count * 3);
  const uvs = new Float32Array(count * 2);
  const colors = new Float32Array(count * 3); // r=snowWeight, g=wetness, b=hollowAO

  for (let j = 0; j < nz; j += 1) {
    const z = zs[j];
    const cx = riverCenter(z);
    const hw = riverHalfWidth(z);
    for (let i = 0; i < nx; i += 1) {
      const x = xs[i];
      const y = groundHeight(x, z);
      const edge = Math.abs(x - cx) - hw;
      const idx = j * nx + i;

      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;

      uvs[idx * 2] = x * 0.25;
      uvs[idx * 2 + 1] = z * 0.25;

      // Snow cover starts organically along the bank with soft snowdrifts spilling over pebbles
      const n = noise2D(x * 0.45, z * 0.45) * 0.65 + noise2D(x * 1.35 + 7.2, z * 1.35 - 4.1) * 0.35;
      const snowWeight = smoothstep(0.03, 0.32, y + n * 0.14) * smoothstep(-0.22, 0.48, edge + n * 0.55);
      const wet = 1 - smoothstep(0.02, 0.32, y);
      // Soft wind-drift hollow occlusion tint
      const hollow = 0.5 + 0.28 * noise2D(x * 0.22 + 3.1, z * 0.22 - 1.7) + 0.18 * noise2D(x * 0.72, z * 0.72);
      colors[idx * 3] = clamp(snowWeight, 0, 1);
      colors[idx * 3 + 1] = clamp(wet, 0, 1);
      colors[idx * 3 + 2] = clamp(hollow, 0, 1);
    }
  }

  const indices = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let ptr = 0;
  for (let j = 0; j < nz - 1; j += 1) {
    for (let i = 0; i < nx - 1; i += 1) {
      const a = j * nx + i;
      const b = a + 1;
      const c = a + nx;
      const d = c + 1;
      indices[ptr++] = a;
      indices[ptr++] = c;
      indices[ptr++] = b;
      indices[ptr++] = b;
      indices[ptr++] = c;
      indices[ptr++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.0,
    vertexColors: true,
    envMapIntensity: 0.36,
  });

  mat.customProgramCacheKey = () => 'valley-snow-terrain-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPebbles = { value: textures.pebbles };
    shader.uniforms.uPebblesN = { value: textures.pebblesN };
    shader.uniforms.uGravel = { value: textures.gravel };
    shader.uniforms.uSunDir = { value: sunDir.clone() };

    shader.vertexShader =
      'varying vec3 vWorldPos; varying vec3 vWorldN; varying vec3 vTerrainData;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 wpTerrain = modelMatrix * vec4(transformed, 1.0);
         vWorldPos = wpTerrain.xyz;
         vWorldN = normalize(mat3(modelMatrix) * objectNormal);
         vTerrainData = color;`,
      );

    shader.fragmentShader =
      `uniform sampler2D uPebbles, uPebblesN, uGravel;
       uniform vec3 uSunDir;
       varying vec3 vWorldPos;
       varying vec3 vWorldN;
       varying vec3 vTerrainData;

       float snowHash(vec2 p) {
         return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
       }
       float snowNoise(vec2 p) {
         vec2 i = floor(p);
         vec2 f = fract(p);
         vec2 u = f * f * (3.0 - 2.0 * f);
         return mix(
           mix(snowHash(i), snowHash(i + vec2(1.0, 0.0)), u.x),
           mix(snowHash(i + vec2(0.0, 1.0)), snowHash(i + vec2(1.0, 1.0)), u.x),
           u.y
         );
       }
      \n` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `// Do not multiply diffuse by packed vTerrainData vertex colors!
           vec2 puvA = vWorldPos.xz * 0.42;
           vec2 puvB = mat2(0.76, -0.65, 0.65, 0.76) * vWorldPos.xz * 0.17 + vec2(2.3, 1.1);
           vec3 pebA = texture2D(uPebbles, puvA).rgb;
           vec3 pebB = texture2D(uPebbles, puvB).rgb;
           vec3 grav = texture2D(uGravel, vWorldPos.xz * 0.31).rgb;

           // Underwater river pebbles & frozen bank gravel (CC0 Poly Haven)
           vec3 bedCol = mix(pebA, pebB, 0.42) * vec3(0.56, 0.62, 0.64);
           vec3 bankCol = mix(bedCol, grav * vec3(0.46, 0.48, 0.52), smoothstep(-0.08, 0.26, vWorldPos.y));

           // Darken wet river stones & shoreline gravel right near water level
           float wetness = vTerrainData.g;
           bankCol *= mix(1.0, 0.44, wetness);

           // Snow albedo: wind-sculpted winter snow with organic sastrugi shading
           float nMacro = snowNoise(vWorldPos.xz * 0.14);
           float nDrift = snowNoise(vWorldPos.xz * vec2(0.42, 0.18) + vec2(nMacro * 1.8));
           float nMid = snowNoise(vWorldPos.xz * 0.95 + vec2(nMacro * 1.4));
           float nGrain = snowNoise(vWorldPos.xz * 8.5);
           // Band-limit micro-detail by screen footprint so snow never shimmers!
           float foot = max(length(dFdx(vWorldPos.xz)), length(dFdy(vWorldPos.xz)));
           float nearMask = 1.0 - smoothstep(0.025, 0.12, foot);

           vec3 crispSnow = mix(vec3(0.74, 0.84, 0.96), vec3(0.96, 0.97, 0.99), clamp(vTerrainData.b * 0.55 + nDrift * 0.45, 0.0, 1.0));
           crispSnow *= 0.94 + 0.08 * nMid + 0.03 * nearMask * (nGrain - 0.5);

           // Steep river cutbanks show dark frozen gravel/rock poking through snow
           float slopeSnow = smoothstep(0.42, 0.74, vWorldN.y + (nMid - 0.5) * 0.24);
           float snowAmt = clamp(vTerrainData.r * slopeSnow, 0.0, 1.0);

           diffuseColor.rgb = mix(bankCol, crispSnow, snowAmt);`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float tWet = vTerrainData.g;
           float tSnow = clamp(vTerrainData.r * smoothstep(0.42, 0.74, vWorldN.y), 0.0, 1.0);
           // Wet shore pebbles are glossy; wind-packed snow has soft satin roughness
           roughnessFactor = mix(mix(0.86, 0.22, tWet), 0.68, tSnow);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
           float fFoot = max(length(dFdx(vWorldPos.xz)), length(dFdy(vWorldPos.xz)));
           float fNear = 1.0 - smoothstep(0.02, 0.11, fFoot);
           float fSnow = clamp(vTerrainData.r * smoothstep(0.42, 0.74, vWorldN.y), 0.0, 1.0);
           if (fNear > 0.01) {
             // Band-limited sculpted wind sastrugi ripples on snow + pebble normal on river bed
             vec2 pebN = texture2D(uPebblesN, vWorldPos.xz * 0.42).rg * 2.0 - 1.0;
             vec2 sUv = mat2(0.82, -0.57, 0.57, 0.82) * vWorldPos.xz;
             float s0 = snowNoise(sUv * vec2(1.15, 0.42)) + 0.35 * snowNoise(sUv * vec2(3.6, 1.9));
             float sx = snowNoise((sUv + vec2(0.06, 0.0)) * vec2(1.15, 0.42)) + 0.35 * snowNoise((sUv + vec2(0.06, 0.0)) * vec2(3.6, 1.9)) - s0;
             float sz = snowNoise((sUv + vec2(0.0, 0.06)) * vec2(1.15, 0.42)) + 0.35 * snowNoise((sUv + vec2(0.0, 0.06)) * vec2(3.6, 1.9)) - s0;
             vec2 snowBump = vec2(sx, sz) * 4.4;
             vec2 bump = mix(pebN * 0.62, snowBump, fSnow) * fNear;
             vec3 wn = normalize(vWorldN + vec3(bump.x, 0.0, bump.y));
             normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
           }`,
        )
        .replace(
          '#include <dithering_fragment>',
          `// Luminous cold alpine-blue snow shadow tint (zero grid-square sparkle artifacts!)
           float sMask = clamp(vTerrainData.r * smoothstep(0.42, 0.74, vWorldN.y), 0.0, 1.0);
           float sunLit = max(0.0, dot(normalize(vWorldN), uSunDir));
           gl_FragColor.rgb += sMask * (1.0 - sunLit) * vec3(0.016, 0.036, 0.068);
           #include <dithering_fragment>`,
        );
  };

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ValleySnowTerrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return { mesh, disposables: [geo, mat] };
}

/**
 * Build broken, jagged translucent pale-blue shelf ice patches along sheltered
 * pockets of the riverbank (never a uniform straight artificial ribbon!).
 */
function buildShoreIce() {
  const group = new THREE.Group();
  group.name = 'ValleyShoreIce';
  const disposables = [];

  const iceMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#a8d0ea'),
    roughness: 0.16,
    metalness: 0.0,
    transparent: true,
    opacity: 0.78,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    envMapIntensity: 1.1,
    vertexColors: true,
  });
  disposables.push(iceMat);

  // Discrete natural fractured ice shelves tucked into sheltered eddies along both banks
  const patches = [
    { side: 1, z0: 21.5, z1: 11.5, maxW: 1.55 },
    { side: 1, z0: 4.8, z1: -3.2, maxW: 1.25 },
    { side: 1, z0: -14.0, z1: -26.5, maxW: 1.75 },
    { side: 1, z0: -41.0, z1: -56.0, maxW: 1.60 },
    { side: -1, z0: 23.0, z1: 13.0, maxW: 1.35 },
    { side: -1, z0: 2.5, z1: -9.5, maxW: 1.65 },
    { side: -1, z0: -20.0, z1: -33.5, maxW: 1.45 },
    { side: -1, z0: -48.0, z1: -66.0, maxW: 1.85 },
  ];

  const segZ = 32;
  const segAcross = 4;

  for (const patch of patches) {
    const { side, z0, z1, maxW } = patch;
    const cols = segAcross + 1;
    const rows = segZ + 1;
    const positions = new Float32Array(cols * rows * 3);
    const colors = new Float32Array(cols * rows * 3);
    const indices = [];

    for (let j = 0; j < rows; j += 1) {
      const v = j / segZ;
      const z = z1 + (z0 - z1) * v;
      const cx = riverCenter(z);
      const hw = riverHalfWidth(z);

      // Taper smoothly to zero at both ends of each ice shelf + jagged fracture edge
      const env = Math.sin(v * Math.PI);
      const jagged =
        0.52 +
        0.34 * noise2D(z * 0.42 + side * 7.1, side * 2.3) +
        0.22 * noise2D(z * 1.15 - side * 3.8, side * 5.7);
      const shelfWidth = clamp(maxW * Math.pow(env, 0.55) * jagged, 0.04, maxW * 1.25);

      for (let i = 0; i < cols; i += 1) {
        const u = i / segAcross;
        const bankReach = -0.35 + u * (shelfWidth + 0.35);
        const x = cx + side * (hw - bankReach);

        let y;
        if (u < 0.65) y = 0.045 - u * 0.028;
        else if (u < 0.90) y = 0.026 - (u - 0.65) * 0.07;
        else y = -0.025;

        const idx = j * cols + i;
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = z;

        // Frosted white snow collar near bank -> glassy dark-cyan translucent ice lip at water
        const frost = 1 - smoothstep(0.08, 0.72, u);
        colors[idx * 3] = 0.46 + 0.48 * frost;
        colors[idx * 3 + 1] = 0.68 + 0.28 * frost;
        colors[idx * 3 + 2] = 0.84 + 0.14 * frost;
      }
    }

    for (let j = 0; j < segZ; j += 1) {
      for (let i = 0; i < segAcross; i += 1) {
        const a = j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        if (side > 0) indices.push(a, b, c, b, d, c);
        else indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, iceMat);
    mesh.receiveShadow = true;
    mesh.renderOrder = 2;
    group.add(mesh);
    disposables.push(geo);
  }

  return { group, disposables };
}

/**
 * Build sculpted 3D animal tracks pressed into the snow (bear palm + 5 toe pads,
 * plus delicate fox prints). Uses cool alpine snow colors only (no warm donut halo!).
 */
function buildAnimalTracks() {
  const rawPrints = generateAnimalTracks();
  // Expand every bear print into palm pad + 5 realistic front toe-pad impressions!
  const pads = [];
  for (const pr of rawPrints) {
    if (pr.kind === 'bear') {
      const cosY = Math.cos(pr.yaw);
      const sinY = Math.sin(pr.yaw);
      // Main oval heel/palm depression
      pads.push({
        x: pr.x - sinY * 0.03,
        z: pr.z - cosY * 0.03,
        yaw: pr.yaw,
        length: pr.length * 0.74,
        width: pr.width * 0.96,
        depth: pr.depth,
      });
      // Five front toe dimples curving across the leading edge of the paw
      for (let t = 0; t < 5; t += 1) {
        const u = (t - 2) / 2; // -1..+1
        const localX = u * pr.width * 0.44;
        const localZ = pr.length * (0.48 - 0.14 * u * u);
        const wx = pr.x + localX * cosY + localZ * sinY;
        const wz = pr.z - localX * sinY + localZ * cosY;
        pads.push({
          x: wx,
          z: wz,
          yaw: pr.yaw + u * 0.18,
          length: 0.068,
          width: 0.048,
          depth: pr.depth * 0.78,
        });
      }
    } else {
      pads.push(pr);
    }
  }

  const group = new THREE.Group();
  group.name = 'ValleyAnimalTracks';
  const disposables = [];

  const rings = 4;
  const segs = 12;
  const vertsPerPrint = 1 + rings * segs;
  const trisPerPrint = segs + (rings - 1) * segs * 2;

  const positions = new Float32Array(pads.length * vertsPerPrint * 3);
  const normals = new Float32Array(pads.length * vertsPerPrint * 3);
  const colors = new Float32Array(pads.length * vertsPerPrint * 4);
  const indices = new Uint32Array(pads.length * trisPerPrint * 3);

  let vCursor = 0;
  let iCursor = 0;

  // Cool snow-matched palette so rims look like real pushed snow, never orange rings!
  const profile = [
    [0.54, -0.82, [0.46, 0.60, 0.80], 0.94],
    [0.88, 0.10, [0.70, 0.81, 0.94], 0.92],
    [1.16, 0.44, [0.91, 0.95, 1.00], 0.78],
    [1.62, 0.01, [0.88, 0.93, 0.99], 0.0],
  ];

  for (const pr of pads) {
    const baseVert = vCursor;
    const cosY = Math.cos(pr.yaw);
    const sinY = Math.sin(pr.yaw);
    const rx = pr.width * 0.5;
    const rz = pr.length * 0.5;

    const cy = groundHeight(pr.x, pr.z);
    positions[vCursor * 3] = pr.x;
    positions[vCursor * 3 + 1] = cy + 0.008;
    positions[vCursor * 3 + 2] = pr.z;
    normals[vCursor * 3] = 0;
    normals[vCursor * 3 + 1] = 1;
    normals[vCursor * 3 + 2] = 0;
    colors[vCursor * 4] = 0.38;
    colors[vCursor * 4 + 1] = 0.54;
    colors[vCursor * 4 + 2] = 0.76;
    colors[vCursor * 4 + 3] = 0.95;
    vCursor += 1;

    for (let r = 0; r < rings; r += 1) {
      const [radMul, hFrac, rgb, alpha] = profile[r];
      for (let s = 0; s < segs; s += 1) {
        const ang = (s / segs) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);

        const lx = ca * rx * radMul;
        const lz = sa * rz * radMul;
        const wx = pr.x + lx * cosY + lz * sinY;
        const wz = pr.z - lx * sinY + lz * cosY;
        const gy = groundHeight(wx, wz);

        const hOff = hFrac < 0 ? 0.009 : 0.011 + hFrac * pr.depth;
        positions[vCursor * 3] = wx;
        positions[vCursor * 3 + 1] = gy + hOff;
        positions[vCursor * 3 + 2] = wz;

        const tilt = r === 0 ? -0.45 : r === 1 ? -1.15 : r === 2 ? 0.42 : 0.12;
        const nxL = ca * tilt;
        const nzL = sa * tilt;
        const wnx = nxL * cosY + nzL * sinY;
        const wnz = -nxL * sinY + nzL * cosY;
        const nLen = Math.hypot(wnx, 1, wnz);
        normals[vCursor * 3] = wnx / nLen;
        normals[vCursor * 3 + 1] = 1 / nLen;
        normals[vCursor * 3 + 2] = wnz / nLen;

        colors[vCursor * 4] = rgb[0];
        colors[vCursor * 4 + 1] = rgb[1];
        colors[vCursor * 4 + 2] = rgb[2];
        colors[vCursor * 4 + 3] = alpha;
        vCursor += 1;
      }
    }

    for (let s = 0; s < segs; s += 1) {
      const a = baseVert + 1 + s;
      const b = baseVert + 1 + ((s + 1) % segs);
      indices[iCursor++] = baseVert;
      indices[iCursor++] = b;
      indices[iCursor++] = a;
    }

    for (let r = 0; r < rings - 1; r += 1) {
      const r0 = baseVert + 1 + r * segs;
      const r1 = baseVert + 1 + (r + 1) * segs;
      for (let s = 0; s < segs; s += 1) {
        const sNext = (s + 1) % segs;
        const a = r0 + s;
        const b = r0 + sNext;
        const c = r1 + s;
        const d = r1 + sNext;
        indices[iCursor++] = a;
        indices[iCursor++] = b;
        indices[iCursor++] = c;
        indices[iCursor++] = b;
        indices[iCursor++] = d;
        indices[iCursor++] = c;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));

  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.0,
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    envMapIntensity: 0.35,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.renderOrder = 1;
  group.add(mesh);
  disposables.push(geo, mat);

  return { group, printCount: rawPrints.length, disposables };
}

export function buildValleyTerrain(scene, sunDir, textures) {
  const group = new THREE.Group();
  group.name = 'ValleyTerrainRoot';
  const disposables = [];

  const terrain = buildTerrainMesh(sunDir, textures);
  group.add(terrain.mesh);
  disposables.push(...terrain.disposables);

  const ice = buildShoreIce();
  group.add(ice.group);
  disposables.push(...ice.disposables);

  const tracks = buildAnimalTracks();
  group.add(tracks.group);
  disposables.push(...tracks.disposables);

  scene.add(group);

  return {
    group,
    terrainMesh: terrain.mesh,
    shoreIceGroup: ice.group,
    trackCount: tracks.printCount,
    dispose() {
      group.removeFromParent();
      for (const d of disposables) d?.dispose?.();
    },
  };
}
