/**
 * Winter river mist ribbons and optical falling snow for Play Dead (`--scene valley`).
 *
 * Adapts the tileable fractal mist texture and depth-softened falling snow look
 * from src/scene/bear-close-env.mjs so the wide valley and close-up bear share
 * one seamless atmosphere.
 */

import * as THREE from 'three';
import { makeRng, riverCenter, riverHalfWidth } from './valley-geo.mjs';

function makeMistTexture() {
  const size = 256;
  const rng = makeRng(4419);
  const pixels = new Float32Array(size * size);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => t * t * (3 - 2 * t);

  for (let n = 8; n <= 64; n *= 2) {
    const pts = Float32Array.from({ length: n * n }, rng);
    const at = (x, y) => pts[(y % n) * n + (x % n)];
    for (let j = 0; j < size; j += 1) {
      const y = (j * n) / size;
      const v = Math.floor(y);
      const fy = smooth(y - v);
      for (let i = 0; i < size; i += 1) {
        const x = (i * n) / size;
        const u = Math.floor(x);
        const fx = smooth(x - u);
        const a = lerp(at(u, v), at(u + 1, v), fx);
        const b = lerp(at(u, v + 1), at(u + 1, v + 1), fx);
        pixels[j * size + i] += (lerp(a, b, fy) * 4) / n;
      }
    }
  }

  const data = Uint8Array.from(pixels, (v) => Math.min(255, Math.max(0, Math.round(v * 255))));
  const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

const MIST_VERTEX = /* glsl */ `
attribute vec3 aOffset;
attribute vec3 aParams; // x=width, y=height, z=seed

uniform float uTime;

varying vec2 vUv;
varying float vSeed;
varying vec3 vWorldPos;
varying float vCamDist;

void main() {
  vUv = uv;
  vSeed = aParams.z;

  // Soft billboard facing camera horizontally so mist layers stay volumetric without card edges
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 camUp = vec3(0.0, 1.0, 0.0);

  vec3 center = aOffset;
  // Gentle slow downstream mist drift
  center.z += mod(uTime * 0.42 + aParams.z * 14.0, 14.0) - 7.0;
  center.y += sin(uTime * 0.35 + aParams.z * 6.28) * 0.14;

  vec3 worldPos = center + camRight * (position.x * aParams.x) + camUp * (position.y * aParams.y);
  vWorldPos = worldPos;
  vec4 mv = viewMatrix * vec4(worldPos, 1.0);
  vCamDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const MIST_FRAGMENT = /* glsl */ `
uniform sampler2D uMist;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;

varying vec2 vUv;
varying float vSeed;
varying vec3 vWorldPos;
varying float vCamDist;

void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float r = length(c * vec2(1.0, 1.25));
  if (r > 1.0) discard;

  vec2 drift = vec2(vSeed * 4.7 + uTime * 0.018, -uTime * 0.012);
  float n1 = texture2D(uMist, vUv * 1.45 + drift).r;
  float n2 = texture2D(uMist, vUv * 2.85 - drift * 1.4 + vec2(n1 * 0.32)).r;
  float wisps = smoothstep(0.32, 0.78, n1 * 0.58 + n2 * 0.54);
  float radial = pow(max(0.0, 1.0 - r * r), 2.1);

  // Fade gently near lens and near river surface so no hard intersections ever appear
  float nearFade = smoothstep(4.5, 16.0, vCamDist);
  float farFade = 1.0 - smoothstep(105.0, 185.0, vCamDist);
  float waterFade = smoothstep(0.08, 0.85, vWorldPos.y);

  // Soft golden/icy river mist hovering visibly over the cold river bends (capped <= 24%)
  float alpha = radial * wisps * nearFade * farFade * waterFade * 0.24;
  if (alpha < 0.004) discard;

  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float forwardSun = pow(clamp(dot(viewDir, uSunDir), 0.0, 1.0), 2.4);
  vec3 coolMist = vec3(0.58, 0.76, 0.96);
  vec3 warmMist = uSunColor * vec3(0.82, 0.56, 0.32);
  vec3 col = mix(coolMist, warmMist, forwardSun * 0.88);

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const VALLEY_SNOW_VERTEX = /* glsl */ `
attribute float aSize;
attribute float aSeed;
attribute float aSpeed;

uniform float uTime;
uniform vec3 uCamCenter;
uniform vec3 uBoxSize;
uniform float uPixelHeight;
uniform vec3 uSunDir;

varying float vBlur;
varying float vAlpha;
varying float vSunTint;
varying float vSeed;

void main() {
  vSeed = aSeed;

  // Deterministic wrapping 3D snow volume anchored around the live camera!
  vec3 p = position;
  p.y -= uTime * aSpeed;
  p.x += sin(uTime * 0.95 + aSeed * 19.3) * 0.38 + uTime * 0.22;
  p.z += cos(uTime * 0.72 + aSeed * 13.7) * 0.28;

  vec3 rel = mod(p - uCamCenter + uBoxSize * 0.5, uBoxSize) - uBoxSize * 0.5;
  vec3 worldPos = uCamCenter + rel;

  vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
  float dist = max(-mvPos.z, 0.15);

  // Soft depth-of-field bokeh on near flakes + crisp visible snowflakes across foreground & river!
  float coc = smoothstep(5.5, 0.75, dist);
  vBlur = clamp(coc * (0.62 + 0.38 * aSeed), 0.0, 1.0);

  float base = aSize / dist;
  float diameter = uPixelHeight * (2.65 * base + vBlur * (0.008 + 0.018 * aSeed));
  gl_PointSize = clamp(diameter, 2.8, 62.0);

  float nearFade = smoothstep(0.45, 1.35, dist);
  float farFade = 1.0 - smoothstep(22.0, 38.0, dist);
  float groundFade = smoothstep(-0.2, 0.35, worldPos.y);
  vAlpha = (0.96 - 0.22 * vBlur) * nearFade * farFade * groundFade * mix(0.72, 1.0, aSeed);

  vec3 viewDir = normalize(worldPos - cameraPosition);
  vSunTint = pow(clamp(dot(viewDir, uSunDir) * 0.5 + 0.5, 0.0, 1.0), 2.2);
  gl_Position = projectionMatrix * mvPos;
}
`;

const VALLEY_SNOW_FRAGMENT = /* glsl */ `
varying float vBlur;
varying float vAlpha;
varying float vSunTint;
varying float vSeed;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r = length(uv);
  if (r > 1.0) discard;

  float rough = sin(uv.x * 7.5 + vSeed * 31.0) * sin(uv.y * 6.8 - vSeed * 13.0);
  float radius = r + rough * 0.14 * (1.0 - vBlur);
  float shape = 1.0 - smoothstep(mix(0.38, 0.04, vBlur), 1.0, radius);
  // Cold icy-blue shaded snow vs sunlit warm golden-white snow flakes
  vec3 col = mix(vec3(1.15, 1.55, 2.05), vec3(3.1, 2.55, 1.72), vSunTint);
  float a = shape * vAlpha;
  if (a < 0.01) discard;

  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function buildValleyAtmosphere(scene, sharedUniforms) {
  const group = new THREE.Group();
  group.name = 'ValleyAtmosphere';
  const disposables = [];

  // 1. Drifting river mist ribbons hugging the cold water channel
  const mistTex = makeMistTexture();
  disposables.push(mistTex);

  const mistCount = 34;
  const rng = makeRng(73109);
  const basePlane = new THREE.PlaneGeometry(1, 1);
  const mistGeo = new THREE.InstancedBufferGeometry();
  mistGeo.index = basePlane.index;
  mistGeo.attributes.position = basePlane.attributes.position;
  mistGeo.attributes.uv = basePlane.attributes.uv;
  basePlane.dispose();

  const offsets = new Float32Array(mistCount * 3);
  const params = new Float32Array(mistCount * 3);

  for (let i = 0; i < mistCount; i += 1) {
    const t = i / (mistCount - 1);
    const z = -152 + t * 165 + (rng() - 0.5) * 4.0;
    const cx = riverCenter(z);
    const hw = riverHalfWidth(z);
    const x = cx + (rng() - 0.5) * hw * 0.95;
    const y = 0.72 + rng() * 1.45;
    offsets[i * 3] = x;
    offsets[i * 3 + 1] = y;
    offsets[i * 3 + 2] = z;

    params[i * 3] = 9.5 + rng() * 11.5; // width
    params[i * 3 + 1] = 2.4 + rng() * 2.6; // height
    params[i * 3 + 2] = rng();
  }

  mistGeo.setAttribute('aOffset', new THREE.InstancedBufferAttribute(offsets, 3));
  mistGeo.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 3));
  mistGeo.instanceCount = mistCount;

  const mistMat = new THREE.ShaderMaterial({
    vertexShader: MIST_VERTEX,
    fragmentShader: MIST_FRAGMENT,
    uniforms: {
      uMist: { value: mistTex },
      uTime: sharedUniforms.uTime,
      uSunDir: sharedUniforms.uSunDir,
      uSunColor: sharedUniforms.uSunColor,
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
  });

  const mistMesh = new THREE.Mesh(mistGeo, mistMat);
  mistMesh.name = 'ValleyRiverMist';
  mistMesh.frustumCulled = false;
  mistMesh.renderOrder = 6;
  group.add(mistMesh);
  disposables.push(mistGeo, mistMat);

  // 2. Optical falling snow volume surrounding the active camera
  const snowCount = 2600;
  const box = new THREE.Vector3(42, 22, 42);
  const positions = new Float32Array(snowCount * 3);
  const sizes = new Float32Array(snowCount);
  const seeds = new Float32Array(snowCount);
  const speeds = new Float32Array(snowCount);

  for (let i = 0; i < snowCount; i += 1) {
    positions[i * 3] = (rng() - 0.5) * box.x;
    positions[i * 3 + 1] = (rng() - 0.5) * box.y;
    positions[i * 3 + 2] = (rng() - 0.5) * box.z;
    sizes[i] = 0.012 + Math.pow(rng(), 2.0) * 0.028;
    seeds[i] = rng();
    speeds[i] = 0.55 + rng() * 0.75;
  }

  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  snowGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  snowGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  snowGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));

  const snowUniforms = {
    uTime: sharedUniforms.uTime,
    uCamCenter: { value: new THREE.Vector3() },
    uBoxSize: { value: box },
    uPixelHeight: { value: 1080 },
    uSunDir: sharedUniforms.uSunDir,
  };

  const snowMat = new THREE.ShaderMaterial({
    vertexShader: VALLEY_SNOW_VERTEX,
    fragmentShader: VALLEY_SNOW_FRAGMENT,
    uniforms: snowUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
  });

  const snowPoints = new THREE.Points(snowGeo, snowMat);
  snowPoints.name = 'ValleyFallingSnow';
  snowPoints.frustumCulled = false;
  snowPoints.renderOrder = 10;
  group.add(snowPoints);
  disposables.push(snowGeo, snowMat);

  scene.add(group);

  function update(camera, pixelHeight) {
    snowUniforms.uCamCenter.value.copy(camera.position);
    snowUniforms.uPixelHeight.value = pixelHeight;
  }

  return {
    group,
    mistMesh,
    snowPoints,
    update,
    dispose() {
      group.removeFromParent();
      for (const d of disposables) d?.dispose?.();
    },
  };
}
