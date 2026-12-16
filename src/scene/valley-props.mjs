/**
 * Snow-capped alpine granite river & bank boulders + fallen logs for `--scene valley`.
 * Uses CC0 Poly Haven granite boulder diffuse & normal maps with triplanar
 * world-space projection, wet waterline darkening, and snow caps on upper faces.
 */

import * as THREE from 'three';
import { fbm2D, groundHeight, makeRng, riverCenter, riverHalfWidth } from './valley-geo.mjs';

/**
 * Create a smooth indexed natural granite boulder geometry (zero flat-faceted triangles!).
 */
function makeBoulderGeometry(seed, flatTop = false) {
  // Indexed SphereGeometry keeps shared vertices so computeVertexNormals() is silky-smooth!
  const geo = new THREE.SphereGeometry(1.0, 32, 22);
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();

  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    const nx = v.x;
    const ny = v.y;
    const nz = v.z;

    // Multi-frequency organic alpine granite relief
    const n1 = fbm2D(nx * 1.35 + seed * 11.3, nz * 1.35 + ny * 1.15 - seed * 7.1, 3);
    const n2 = fbm2D(ny * 2.5 - seed * 5.2, nx * 2.2 + nz * 1.8, 2);
    const ridge = 1.0 - Math.abs(n1) * 0.55;
    const scale = 0.80 + 0.30 * ridge + 0.12 * n2;

    let x = nx * scale;
    let y = ny * scale;
    let z = nz * scale;

    if (flatTop && y > 0.34) {
      y = 0.34 + (y - 0.34) * 0.40;
    }
    if (y < -0.25) {
      y = -0.25 + (y + 0.25) * 0.62;
    }

    pos.setXYZ(i, x, y, z);
  }

  geo.computeVertexNormals();
  return geo;
}

function makeRockMaterial(sunDir, rockTex, rockNormTex) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.82,
    metalness: 0.0,
    envMapIntensity: 0.45,
  });

  mat.customProgramCacheKey = () => 'valley-snow-boulder-v1';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uRockMap = { value: rockTex };
    shader.uniforms.uRockNorm = { value: rockNormTex };
    shader.uniforms.uSunDir = { value: sunDir.clone() };

    shader.vertexShader =
      'varying vec3 vWPos; varying vec3 vWNorm;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 wpRock = vec4(transformed, 1.0);
         vec3 wnRock = objectNormal;
         #ifdef USE_INSTANCING
           wpRock = instanceMatrix * wpRock;
           wnRock = mat3(instanceMatrix) * wnRock;
         #endif
         wpRock = modelMatrix * wpRock;
         vWPos = wpRock.xyz;
         vWNorm = normalize(mat3(modelMatrix) * wnRock);`,
      );

    shader.fragmentShader =
      `uniform sampler2D uRockMap, uRockNorm;
       uniform vec3 uSunDir;
       varying vec3 vWPos;
       varying vec3 vWNorm;

       vec3 triRock(sampler2D t, vec3 p, vec3 w) {
         return texture2D(t, p.zy).rgb * w.x
              + texture2D(t, p.xz).rgb * w.y
              + texture2D(t, p.xy).rgb * w.z;
       }
       float rockHash(vec2 p) {
         return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
       }
       float rockNoise(vec2 p) {
         vec2 i = floor(p);
         vec2 f = fract(p);
         vec2 u = f * f * (3.0 - 2.0 * f);
         return mix(
           mix(rockHash(i), rockHash(i + vec2(1.0, 0.0)), u.x),
           mix(rockHash(i + vec2(0.0, 1.0)), rockHash(i + vec2(1.0, 1.0)), u.x),
           u.y
         );
       }
      \n` +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           vec3 Nabs = pow(abs(normalize(vWNorm)), vec3(4.0));
           vec3 triW = Nabs / max(0.001, Nabs.x + Nabs.y + Nabs.z);
           vec3 rawRock = triRock(uRockMap, vWPos * 0.48, triW);
           float gLum = dot(rawRock, vec3(0.299, 0.587, 0.114));
           // Cool alpine granite-grey tone with deep wet waterline contrast
           vec3 granite = mix(rawRock, vec3(gLum), 0.52) * vec3(0.42, 0.46, 0.52);

           // Wet dark glossy waterline band within 30 cm of river surface
           float wetBand = 1.0 - smoothstep(0.02, 0.32, vWPos.y);
           granite *= mix(1.0, 0.38, wetBand);

           // Smooth organic snow cap on upward-facing boulder tops above splash zone
           float nCap = rockNoise(vWPos.xz * 1.9) * 0.65 + rockNoise(vWPos.xz * 5.2) * 0.35;
           float aboveSplash = smoothstep(0.22, 0.48, vWPos.y);
           float snowCap = smoothstep(0.48, 0.72, normalize(vWNorm).y + (nCap - 0.5) * 0.28) * aboveSplash;
           vec3 snowCol = mix(vec3(0.78, 0.87, 0.97), vec3(0.96, 0.97, 0.99), nCap);

           diffuseColor.rgb = mix(granite, snowCol, snowCap);`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
           float rWet = 1.0 - smoothstep(0.02, 0.28, vWPos.y);
           float rSnow = smoothstep(0.52, 0.72, normalize(vWNorm).y) * smoothstep(0.18, 0.44, vWPos.y);
           roughnessFactor = mix(mix(0.84, 0.16, rWet), 0.70, rSnow);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
           vec3 nAbs2 = pow(abs(normalize(vWNorm)), vec3(4.0));
           vec3 tW2 = nAbs2 / max(0.001, nAbs2.x + nAbs2.y + nAbs2.z);
           vec3 rn = triRock(uRockNorm, vWPos * 0.48, tW2) * 2.0 - 1.0;
           float nSnow = smoothstep(0.54, 0.74, normalize(vWNorm).y) * smoothstep(0.18, 0.44, vWPos.y);
           vec3 pert = normalize(vWNorm + rn * mix(0.42, 0.12, nSnow));
           normal = normalize((viewMatrix * vec4(pert, 0.0)).xyz);`,
        )
        .replace(
          '#include <dithering_fragment>',
          `float cSnow = smoothstep(0.52, 0.72, normalize(vWNorm).y) * smoothstep(0.18, 0.44, vWPos.y);
           float sLit = max(0.0, dot(normalize(vWNorm), uSunDir));
           gl_FragColor.rgb += cSnow * (1.0 - sLit) * vec3(0.020, 0.042, 0.074);
           #include <dithering_fragment>`,
        );
  };

  return mat;
}

/**
 * Build a few snow-dusted fallen spruce deadwood logs near the riverbank for rich foreground scale.
 */
function buildFallenLogs(sunDir) {
  const group = new THREE.Group();
  group.name = 'ValleyFallenLogs';
  const disposables = [];

  // Tapered gnarled deadwood logs partially buried in snowbanks (no blunt flat ends!)
  const logSpecs = [
    { z: -9.5, side: -1, bankOff: 1.9, len: 5.8, rad: 0.20, yaw: -0.68 },
    { z: -24.0, side: 1, bankOff: 2.8, len: 5.4, rad: 0.19, yaw: 0.95 },
  ];

  const logMat = new THREE.MeshStandardMaterial({
    color: '#3f322a',
    roughness: 0.90,
    metalness: 0.0,
  });
  logMat.customProgramCacheKey = () => 'valley-snow-log-v1';
  logMat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 vLogN; varying vec3 vLogP;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 wpLog = modelMatrix * vec4(transformed, 1.0);
         vLogP = wpLog.xyz;
         vLogN = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader =
      'varying vec3 vLogN; varying vec3 vLogP;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float snowTop = smoothstep(0.45, 0.72, normalize(vLogN).y + 0.14 * sin(vLogP.x * 3.1 + vLogP.z * 2.7));
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90, 0.94, 0.98), snowTop);`,
      );
  };
  disposables.push(logMat);

  for (const s of logSpecs) {
    const x = riverCenter(s.z) + s.side * (riverHalfWidth(s.z) + s.bankOff);
    const y = groundHeight(x, s.z) + s.rad * 0.45;
    const geo = new THREE.CylinderGeometry(s.rad * 0.72, s.rad * 1.05, s.len, 10, 6);
    geo.rotateZ(Math.PI * 0.5);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const bump = 0.03 * Math.sin(px * 4.5 + pz * 7.0);
      pos.setXYZ(i, px, py + bump + Math.sin(px * 0.6) * 0.06, pz + bump);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, logMat);
    mesh.position.set(x, y, s.z);
    mesh.rotation.y = s.yaw;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geo);
  }

  return { group, disposables };
}

export function buildValleyProps(scene, sunDir, rocks, textures) {
  const group = new THREE.Group();
  group.name = 'ValleyProps';
  const disposables = [];

  const rockMat = makeRockMaterial(sunDir, textures.rock, textures.rockN);
  disposables.push(rockMat);

  // Separate perch boulder (hero flat-top mesh) from the 3 instanced boulder archetypes
  const perchRocks = rocks.filter((r) => r.isPerch);
  const instancedBuckets = [[], [], []];
  for (const r of rocks) {
    if (!r.isPerch) instancedBuckets[r.variant % 3].push(r);
  }

  const dummy = new THREE.Object3D();

  // Perch rock
  if (perchRocks.length > 0) {
    const perchGeo = makeBoulderGeometry(9.2, true);
    disposables.push(perchGeo);
    for (const r of perchRocks) {
      const mesh = new THREE.Mesh(perchGeo, rockMat);
      mesh.position.set(r.x, r.y, r.z);
      mesh.rotation.set(r.rotX * 0.3, r.rotY, r.rotZ * 0.3);
      mesh.scale.set(r.rx, r.ry, r.rz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  // Instanced river & shoreline boulders (3 draw calls total for ~120 boulders!)
  for (let v = 0; v < 3; v += 1) {
    const list = instancedBuckets[v];
    if (list.length === 0) continue;
    const geo = makeBoulderGeometry(1.7 + v * 3.4, false);
    const im = new THREE.InstancedMesh(geo, rockMat, list.length);
    im.castShadow = true;
    im.receiveShadow = true;
    for (let i = 0; i < list.length; i += 1) {
      const r = list[i];
      dummy.position.set(r.x, r.y, r.z);
      // Tilt sphere poles away from vertical top so snow caps never show a polar pinch
      dummy.rotation.set(r.rotX + 0.65, r.rotY, r.rotZ + 0.35);
      dummy.scale.set(r.rx, r.ry, r.rz);
      dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.instanceMatrix.needsUpdate = true;
    group.add(im);
    disposables.push(geo, im);
  }

  const logs = buildFallenLogs(sunDir);
  group.add(logs.group);
  disposables.push(...logs.disposables);

  scene.add(group);

  return {
    group,
    rockCount: rocks.length,
    dispose() {
      group.removeFromParent();
      for (const d of disposables) d?.dispose?.();
    },
  };
}
