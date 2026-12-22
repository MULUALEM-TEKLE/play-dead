/**
 * Mountain river renderer for Play Dead (`--scene valley`), adapted from
 * Sierra Water by Rehan (https://patch.gg/rehan/sierra-water, MIT code / CC BY 4.0 art)
 * to run on this repository's single Three.js version (0.175.0) in a snowy winter valley.
 *
 * Keeps Sierra Water's optical core:
 *   - Procedural periodic `surfaceAtlas()` wave-slope / intensity / Voronoi bubble texture
 *   - Channel-space boulder `wakeTexture()` bow-crest & trailing shear-layer map
 *   - Lengyel oblique-near-plane `reflectedCamera()` planar mirror pass (HalfFloat HDR)
 *   - Scene depth refraction pass for submerged pebble riverbed & Beer-Lambert absorption
 *   - Physical `filmFresnel()` (n = 1.333), flowing wave normals, GGX finite-sun-disk
 *     specular path + warm low-sun horizon arc + dancing current glints, and whitewater foam.
 */

import * as THREE from 'three';
import {
  VALLEY_BOUNDS,
  clamp,
  riverCenter,
  riverHalfWidth,
  riverLevel,
  smoothstep,
} from './valley-geo.mjs';

const Z_MIN = -196;
const Z_MAX = 56;

/**
 * Sierra Water's periodic procedural surface atlas (256x256):
 *   RG = wave slopes, B = multi-octave intensity, A = Voronoi bubble-edge distance.
 */
function buildSurfaceAtlas() {
  const n = 256;
  const m = n - 1;
  const size = n * n;
  let seed = 0x719cada;
  function rng() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const randomTable = () => Float32Array.from({ length: size }, rng);
  const random = randomTable();

  function tile(x, y, cells, offset) {
    x *= cells;
    y *= cells;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const wrap = cells - 1;
    const a = (i & wrap) + offset;
    const b = ((i + 1) & wrap) + offset;
    const c = (j & wrap) * n;
    const d = ((j + 1) & wrap) * n;
    x -= i;
    y -= j;
    x *= x * (3 - 2 * x);
    y *= y * (3 - 2 * y);
    return (
      (random[c + a] * (1 - x) + random[c + b] * x) * (1 - y) +
      (random[d + a] * (1 - x) + random[d + b] * x) * y
    );
  }

  const foamX = randomTable();
  const foamY = randomTable();
  function edge(x, y) {
    x *= 16;
    y *= 16;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let d1 = 10;
    let d2 = 10;
    for (let j = iy - 1; j <= iy + 1; j += 1) {
      for (let i = ix - 1; i <= ix + 1; i += 1) {
        const p = (i & 15) + (j & 15) * 16;
        const dx = i + foamX[p] - x;
        const dy = j + foamY[p] - y;
        const d = dx * dx + dy * dy;
        d2 = Math.min(d2, Math.max(d1, d));
        d1 = Math.min(d1, d);
      }
    }
    return Math.sqrt(d2) - Math.sqrt(d1);
  }

  const data = new Uint8Array(size * 4);
  const height = new Float32Array(size);
  const packed = (x) => Math.min(255, Math.max(0, Math.round(255 * x)));

  for (let i = 0; i < size; i += 1) {
    const u = (i & m) / n;
    const v = (i >> 8) / n;
    const x = u + 0.066 * tile(u, v, 8, 0) + 0.012 * tile(u, v, 16, 16);
    const y = v + 0.065 * tile(u, v, 8, 32) + 0.012 * tile(u, v, 16, 48);
    const a = tile(x, y, 4, 60);
    const b = tile(x, y, 8, 64);
    const c = tile(x, y, 16, 72);
    const d = tile(x, y, 32, 88);
    const e = tile(x, y, 64, 120);
    height[i] = 0.43 * b + 0.33 * c + 0.17 * d + 0.07 * e;
    data[4 * i + 2] = packed(a * 0.41 + b * 0.29 + c * 0.19 + d * 0.18 + e * 0.13 - 0.1);
    data[4 * i + 3] = packed(edge(x, y) * 1.64);
  }
  for (let i = 0; i < size; i += 1) {
    const row = i & ~m;
    const dx = height[row + ((i + 1) & m)] - height[row + ((i - 1) & m)];
    const dz = height[(i + n) & (size - 1)] - height[(i - n) & (size - 1)];
    data[4 * i] = packed(0.5 - dx * 3.6);
    data[4 * i + 1] = packed(0.5 - dz * 3.6);
  }

  const tex = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Sierra Water-derived channel-space boulder wake map (bow crests + paired downstream
 * shear wakes flowing in +Z around every exposed river stone).
 */
function buildBoulderWakeMap(rocks) {
  const nx = 192;
  const nz = 1024;
  const stride = (Z_MAX - Z_MIN) / nz;
  const data = new Uint8Array(nx * nz * 4);
  const sq = (v) => v * v;

  for (const stone of rocks) {
    if (!stone.inRiver) continue;
    const { x, y, z, rx, ry, rz, rotY } = stone;
    if (z < Z_MIN || z > Z_MAX) continue;
    const topAbove = y + ry - riverLevel();
    if (topAbove < -0.15 || rx < 0.25) continue;

    const w = riverHalfWidth(z);
    if (Math.abs(x - riverCenter(z)) > w + rx * 0.9) continue;

    const u = (x - riverCenter(z)) / w;
    const cs = Math.cos(rotY);
    const sn = Math.sin(rotY);
    const r = Math.hypot(rx * cs, rz * sn);
    const l = Math.hypot(rx * sn, rz * cs);
    const side = 1.6 * r + 1.1;
    const tail = 3.2 + 3.8 * r;

    const lo = Math.max(0, Math.floor((z - l - 1.1 - Z_MIN) / stride));
    const hi = Math.min(nz, Math.ceil((z + Math.max(tail, l + 1.1) - Z_MIN) / stride));

    for (let j = lo; j < hi; j += 1) {
      const row = Z_MIN + (j + 0.5) * stride;
      const d = row - z; // positive downstream (+Z)
      const span = riverHalfWidth(row);
      const drift = smoothstep(0.1, 3.0, d);
      const mid = riverCenter(row);
      const shift = (mid + span * u - x) * drift;
      const left = x + shift - mid;

      const start = Math.max(0, Math.floor((0.5 + (0.5 * (left - side)) / span) * nx));
      const last = Math.min(nx, Math.ceil((0.5 + (0.5 * (left + side)) / span) * nx));
      const curl = 0.22 * Math.sin((d * 2.8) / (r + 0.35) + z) * drift;

      for (let i = start; i < last; i += 1) {
        const offset = ((2 * (i + 0.5)) / nx - 1) * span - left;
        const idx = (j * nx + i) * 4;
        const across = offset + shift;
        const radial = Math.sqrt(sq((cs * across - sn * d) / rx) + sq((sn * across + cs * d) / rz));
        const rimGap = Math.abs(radial - 0.96);
        const bow = Math.exp(-sq((rimGap * Math.sqrt(rx * rz)) / (0.20 + 0.14 * r))) * smoothstep(0.5, -0.5, d / (l + 0.4));
        const collar = Math.exp(-sq((rimGap * Math.sqrt(rx * rz)) / (0.15 + 0.10 * r))) * 0.65;
        const lateral = Math.abs(offset - curl);
        const lane = r * (1.0 - 0.24 * drift);
        const wakeW = 0.15 + 0.16 * r + 0.032 * Math.max(0, d);
        const wake =
          smoothstep(-0.15, 0.45, d) *
          (1.0 - smoothstep(0.15 * tail, tail, d)) *
          Math.exp(-sq((lateral - lane) / wakeW));

        const bowByte = Math.round(255 * clamp(Math.max(bow, collar), 0, 1));
        const wakeByte = Math.round(255 * clamp(wake, 0, 1));
        if (bowByte > data[idx]) data[idx] = bowByte;
        if (wakeByte > data[idx + 1]) data[idx + 1] = wakeByte;
      }
    }
  }

  const tex = new THREE.DataTexture(data, nx, nz, THREE.RGBAFormat);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Sierra Water's Lengyel oblique-near-plane reflected camera (`src/stage.js`).
 * Reflects both camera position and up vector across y = height so handedness
 * stays positive (normal front-face culling, zero winding flip).
 */
const _up = new THREE.Vector3(0, 1, 0);
const _look = new THREE.Vector3();
const _plane = new THREE.Plane();
const _clip = new THREE.Vector4();
const _q = new THREE.Vector4();

function updateReflectedCamera(camera, mirror, matrix, height = 0.0) {
  mirror.position.copy(camera.position);
  mirror.position.y = 2 * height - mirror.position.y;
  mirror.up.copy(camera.up).applyQuaternion(camera.quaternion).reflect(_up);
  camera.getWorldDirection(_look).reflect(_up).add(mirror.position);
  mirror.lookAt(_look);
  mirror.updateMatrixWorld(true);

  mirror.projectionMatrix.copy(camera.projectionMatrix);
  // Keep a small overscan margin so wave-perturbed reflection rays stay on-target
  mirror.projectionMatrix.elements[0] *= 0.86;
  mirror.projectionMatrix.elements[5] *= 0.80;

  matrix
    .set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
    .multiply(mirror.projectionMatrix)
    .multiply(mirror.matrixWorldInverse);

  // Oblique near plane clipping geometry below the water surface
  const margin = 0.06;
  _plane.set(_up, -height + margin).applyMatrix4(mirror.matrixWorldInverse);
  _clip.set(_plane.normal.x, _plane.normal.y, _plane.normal.z, _plane.constant);
  const e = mirror.projectionMatrix.elements;
  _q.set(Math.sign(_clip.x) / e[0], Math.sign(_clip.y) / e[5], -1, (1 + e[10]) / e[14]);
  const dot = _clip.dot(_q);
  if (Math.abs(dot) > 1e-5) {
    const scale = 2.0 / dot;
    _clip.multiplyScalar(scale);
    e[2] = _clip.x;
    e[6] = _clip.y;
    e[10] = _clip.z + 1.0;
    e[14] = _clip.w;
  }
  mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
}

/**
 * Curved channel-following water ribbon geometry spanning Z_MIN..Z_MAX.
 * Extends 1.3 m past riverHalfWidth on each bank so the water tucks cleanly
 * underneath the snow banks and shore ice with zero shoreline gaps.
 */
function buildRiverMeshGeometry() {
  const cols = 42;
  const rows = 220;
  const vertCount = (cols + 1) * (rows + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const channelFlow = new Float32Array(vertCount * 2); // local tangent (tx, tz) downstream
  const indices = new Uint32Array(cols * rows * 6);

  for (let j = 0; j <= rows; j += 1) {
    const v = j / rows;
    const z = Z_MIN + (Z_MAX - Z_MIN) * v;
    const cx = riverCenter(z);
    const hw = riverHalfWidth(z) + 1.25;
    const slopeX = (riverCenter(z + 0.5) - riverCenter(z - 0.5)) / 1.0;
    const tLen = Math.hypot(slopeX, 1.0);
    const tx = slopeX / tLen;
    const tz = 1.0 / tLen;

    for (let i = 0; i <= cols; i += 1) {
      const u = i / cols;
      const s = u * 2 - 1;
      const idx = j * (cols + 1) + i;
      positions[idx * 3] = cx + s * hw;
      positions[idx * 3 + 1] = riverLevel();
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = u;
      uvs[idx * 2 + 1] = v;
      channelFlow[idx * 2] = tx;
      channelFlow[idx * 2 + 1] = tz;
    }
  }

  let ptr = 0;
  for (let j = 0; j < rows; j += 1) {
    for (let i = 0; i < cols; i += 1) {
      const a = j * (cols + 1) + i;
      const b = a + 1;
      const c = a + (cols + 1);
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
  geo.setAttribute('aFlow', new THREE.BufferAttribute(channelFlow, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  return geo;
}

const WATER_VERTEX = /* glsl */ `
attribute vec2 aFlow;

uniform float uTime;
uniform sampler2D uAtlas;
uniform mat4 uMirrorMatrix;
uniform mat4 uSunShadowMatrix;

varying vec3 vWorldPos;
varying vec2 vUv;
varying vec2 vFlow;
varying vec4 vClipPos;
varying vec4 vMirrorPos;
varying vec4 vShadowCoord;
varying float vViewDist;

void main() {
  vUv = uv;
  vFlow = aFlow;
  vec3 world = (modelMatrix * vec4(position, 1.0)).xyz;

  // Subtle flowing swell displacement in mid-channel (damped cleanly near shore ice)
  float bankFade = 1.0 - smoothstep(0.68, 0.95, abs(uv.x * 2.0 - 1.0));
  vec2 flowCoord = vec2(uv.x * 3.4, uv.y * 46.0 - uTime * 0.42);
  float swell = texture2D(uAtlas, flowCoord * 0.14).b - 0.5;
  world.y += swell * 0.042 * bankFade;

  vWorldPos = world;
  vec4 mv = viewMatrix * vec4(world, 1.0);
  vViewDist = -mv.z;
  vClipPos = projectionMatrix * mv;
  vMirrorPos = uMirrorMatrix * vec4(world, 1.0);
  vShadowCoord = uSunShadowMatrix * vec4(world, 1.0);
  gl_Position = vClipPos;
}
`;

const WATER_FRAGMENT = /* glsl */ `
#include <packing>

uniform float uTime;
uniform vec2 uClipPlanes;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFogColor;
uniform float uFogDensity;
uniform float uHasShadow;
uniform mat4 uMirrorMatrix;

uniform sampler2D uAtlas;
uniform sampler2D uWakeMask;
uniform sampler2D uFrothMap;
uniform sampler2D uReflection;
uniform sampler2D uRefraction;
uniform sampler2D uRefractionDepth;
uniform sampler2D uSunShadowMap;

varying vec3 vWorldPos;
varying vec2 vUv;
varying vec2 vFlow;
varying vec4 vClipPos;
varying vec4 vMirrorPos;
varying vec4 vShadowCoord;
varying float vViewDist;

// Sierra Water physical water Fresnel (n_water = 1.333, s & p polarizations averaged)
float filmFresnel(vec3 V, vec3 N, float waterPath) {
  float v = clamp(dot(V, N), 0.0, 1.0);
  float t = sqrt(0.43722 + 0.56278 * v * v);
  float rs = (v - 1.333 * t) / (v + 1.333 * t);
  float rp = (t - 1.333 * v) / (t + 1.333 * v);
  float f = 0.5 * (rs * rs + rp * rp);
  return f * (0.42 + 0.58 * smoothstep(0.0, 0.14, waterPath));
}

float readLinearDepth(vec2 uv) {
  float d = texture2D(uRefractionDepth, uv).r;
  return -perspectiveDepthToViewZ(d, uClipPlanes.x, uClipPlanes.y);
}

float sampleSunShadow(vec4 coord) {
  if (uHasShadow < 0.5) return 1.0;
  vec3 p = coord.xyz / max(0.0001, coord.w);
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z < 0.0 || p.z > 1.0) return 1.0;
  vec2 texel = 1.0 / vec2(textureSize(uSunShadowMap,0));
  float bias = 0.0009;
  float lit = 0.0;
  for (int x = -1; x <= 1; x++) {
    for (int y = -1; y <= 1; y++) {
      float depth = unpackRGBAToDepth(texture2D(uSunShadowMap, p.xy + vec2(float(x), float(y)) * texel));
      lit += step(p.z - bias, depth);
    }
  }
  return mix(0.24, 1.0, lit / 9.0);
}

// Sierra Water finite-solar-disk GGX specular + warm low-sun arc + sparkling current glints
vec3 directSunWater(vec3 V, vec3 N, float vis, float roughFoam, float fresnel) {
  float nv = clamp(dot(N, V), 0.0, 1.0);
  float nl = clamp(dot(N, uSunDir), 0.0, 1.0);
  vec3 R = reflect(-V, N);
  float ldotr = clamp(dot(R, uSunDir), 0.0, 1.0);
  vec3 toRay = R - uSunDir * ldotr;
  float solarR = 0.0062;
  vec3 closest = normalize(uSunDir + toRay * min(1.0, solarR * inversesqrt(max(1e-6, dot(toRay, toRay)))));
  vec3 H = normalize(V + closest);
  float nh = clamp(dot(N, H), 0.0, 1.0);
  float hv = clamp(dot(H, V), 0.0, 1.0);
  float fSpec = 0.0204 + 0.9796 * pow(1.0 - hv, 5.0);

  // Filter normal variance so distant river glints remain silky instead of aliasing
  vec3 sx = dFdx(N);
  vec3 sy = dFdy(N);
  float variance = 0.065 * (dot(sx, sx) + dot(sy, sy));
  float a = 0.015 + 0.042 * roughFoam + 0.022 * smoothstep(10.0, 65.0, vViewDist);
  float aa = a * a + min(0.0045, variance);
  float denom = max(1e-5, 1.0 - nh * nh + nh * nh * aa);
  float D = aa / (3.14159265 * denom * denom);
  float mask = smoothstep(0.005, 0.09, nl) * smoothstep(0.0, 0.05, nv);
  float spec = min(14.0, D * fSpec * 0.24 / max(0.18, nv)) * mask;

  // Warm golden low-sun sky sheen across the current
  float sunArc = pow(clamp(dot(R, uSunDir), 0.0, 1.0), 10.0) * fresnel * 0.85;
  float shoulder = 0.38 * pow(nh, 160.0) * (0.14 + 0.65 * fSpec) * mask;

  float distFade = 1.0 - 0.58 * smoothstep(55.0, 165.0, vViewDist);
  vec3 warmGold = uSunColor * vec3(1.05, 0.86, 0.64);
  return warmGold * ((spec + shoulder) * vis + sunArc * (0.35 + 0.65 * vis)) * distFade * (1.0 - 0.85 * roughFoam);
}

void main() {
  vec2 screenUV = clamp(0.5 + 0.5 * vClipPos.xy / max(0.001, vClipPos.w), vec2(0.001), vec2(0.999));
  vec3 V = normalize(cameraPosition - vWorldPos);

  // Channel-aligned flowing coordinates (advects downstream along the curved river!)
  vec2 flowDir = normalize(vFlow);
  vec2 perpDir = vec2(-flowDir.y, flowDir.x);
  vec2 chanP = vec2(dot(vWorldPos.xz, perpDir), dot(vWorldPos.xz, flowDir));

  // Two-phase advected current layers (Sierra Water wave atlas + capillary cross ripples)
  float speed = 0.72 + 0.38 * (1.0 - smoothstep(0.35, 0.92, abs(vUv.x * 2.0 - 1.0)));
  vec2 uvFlowA = vec2(vUv.x * 4.2, vUv.y * 56.0 - uTime * 0.28 * speed);
  vec2 uvFlowB = mat2(0.86, 0.51, -0.51, 0.86) * (vWorldPos.xz * 0.19) - flowDir * uTime * 0.24;
  vec2 uvCap = mat2(0.62, -0.78, 0.78, 0.62) * (vWorldPos.xz * 0.54) - flowDir * uTime * 0.36;

  vec4 wA = texture2D(uAtlas, uvFlowA);
  vec4 wB = texture2D(uAtlas, uvFlowB);
  vec4 wC = texture2D(uAtlas, uvCap);

  // Sample baked boulder bow waves & trailing shear wakes
  vec2 wakeUV = clamp(vUv + (wB.rg - 0.5) * vec2(0.025, 0.004), vec2(0.001), vec2(0.999));
  vec4 wakeTex = texture2D(uWakeMask, wakeUV);
  float bowWake = wakeTex.r;
  float tailWake = wakeTex.g;

  // Distance-aware micro-ripple attenuation so distant water never crawls
  float nearDetail = 1.0 - smoothstep(22.0, 115.0, vViewDist);
  vec2 slope = (wA.rg - 0.5) * 0.56
             + (wB.rg - 0.5) * 0.44
             + (wC.rg - 0.5) * (0.34 * nearDetail);
  slope *= 0.68 + 0.92 * bowWake + 0.62 * tailWake;

  // Rotate local slope gently into world XZ
  vec3 N = normalize(vec3(slope.x, 1.0, slope.y));

  // Depth-based screen-space refraction into pebbly riverbed
  float bedZ = readLinearDepth(screenUV);
  float waterPath = max(0.0, bedZ - vViewDist);
  float refractScale = 0.032 * clamp(waterPath, 0.0, 1.35) * (1.0 - smoothstep(45.0, 130.0, vViewDist));
  vec2 refrUV = clamp(screenUV + slope * refractScale, vec2(0.002), vec2(0.998));

  // Reject refracted samples that accidentally land on an above-water rock/bank
  float refrDepth = readLinearDepth(refrUV);
  float refrPath = refrDepth - vViewDist;
  if (refrPath < 0.0) {
    refrUV = screenUV;
    refrPath = waterPath;
  }

  vec3 bottomRGB = texture2D(uRefraction, refrUV).rgb;

  // Shadow visibility from directional winter sun
  float sunVis = sampleSunShadow(vShadowCoord);

  // Sierra Water Beer-Lambert optical absorption tuned for icy glacial mountain water:
  // Clear dark wet cobbles in shallows -> rich cold alpine indigo-emerald in deep channel
  vec3 extinction = vec3(2.7, 1.75, 1.55);
  vec3 transmission = exp(-extinction * clamp(refrPath, 0.0, 6.0));
  vec3 glacialScatter = mix(vec3(0.009, 0.021, 0.024), vec3(0.018, 0.040, 0.043), sunVis);
  vec3 refracted = mix(vec3(dot(bottomRGB,vec3(.3,.6,.1))), bottomRGB, 0.6) * vec3(0.44, 0.52, 0.55) * transmission + glacialScatter * (1.0 - transmission);

  // Subtle sunlit riverbed caustics in clear shallows
  float shallowMask = smoothstep(0.03, 0.16, refrPath) * (1.0 - smoothstep(0.55, 1.55, refrPath));
  float caustic = smoothstep(0.46, 0.82, wA.b * 0.55 + wC.b * 0.55);
  refracted += vec3(0.20, 0.19, 0.14) * caustic * shallowMask * sunVis * 0.36 * nearDetail;

  // Planar mirror reflection (Sierra Water riverMirror with wave ray perturbation & mip filtering)
  vec3 R = reflect(-V, N);
  R.y = max(R.y, 0.012);
  vec4 mirrorProbe = uMirrorMatrix * vec4(vWorldPos + R * 28.0, 1.0);
  vec2 mirrorUV = mirrorProbe.xy / max(0.01, mirrorProbe.w);
  float edgeDist = max(abs(mirrorUV.x - 0.5), abs(mirrorUV.y - 0.5));
  vec2 clampedMirrorUV = clamp(mirrorUV, vec2(0.004), vec2(0.996));

  vec2 mDx = dFdx(clampedMirrorUV * 960.0);
  vec2 mDy = dFdy(clampedMirrorUV * 960.0);
  float mirrorLod = clamp(0.5 * log2(1.4 + 0.28 * (dot(mDx, mDx) + dot(mDy, mDy))), 0.0, 3.0);
  vec3 reflRGB = textureLod(uReflection, clampedMirrorUV, mirrorLod).rgb;

  // Smooth winter sky fallback near reflection frustum borders
  float skyElev = smoothstep(0.04, 0.45, R.y);
  float sunAlignR = pow(clamp(dot(R, uSunDir), 0.0, 1.0), 4.0);
  vec3 fallbackSky = mix(
    mix(vec3(0.46, 0.62, 0.82), vec3(0.14, 0.28, 0.52), skyElev),
    vec3(1.85, 1.05, 0.48),
    sunAlignR * 0.78
  );
  vec3 envRefl = mix(reflRGB, fallbackSky, smoothstep(0.44, 0.50, edgeDist));
  // Cold water takes the glare of the haze, not its full amber.
  envRefl = mix(vec3(dot(envRefl, vec3(0.3, 0.58, 0.12))) * vec3(0.92, 0.98, 1.04), envRefl, 0.52);

  // Physical Fresnel mix: crisp dark glacial water with shimmering reflections
  float fresnel = filmFresnel(V, N, refrPath);
  vec3 water = mix(refracted, envRefl * 0.90, clamp(fresnel * 1.22, 0.0, 0.94));

  // Whitewater foam around river boulders, wakes, and frothy bank seams
  vec2 frothUV = vec2(vUv.x * 7.5, vUv.y * 88.0 - uTime * 0.48) + slope * 0.14;
  vec3 froth = texture2D(uFrothMap, frothUV).rgb;
  float shoreLine = smoothstep(0.01, 0.10, refrPath) * (1.0 - smoothstep(0.10, 0.28, refrPath));
  float wakeFoam = clamp(bowWake * 0.92 + tailWake * 0.62 + shoreLine * 0.32, 0.0, 1.0);
  float lace = smoothstep(0.28, 0.74, wakeFoam + (froth.r - 0.5) * 0.58 + (wA.a - 0.5) * 0.35);
  float foamAlpha = clamp(lace * smoothstep(0.06, 0.32, wakeFoam), 0.0, 0.88);
  vec3 foamColor = mix(vec3(0.34, 0.43, 0.54), vec3(1.05, 0.92, 0.76), sunVis) * (0.76 + 0.34 * froth.g);

  // Direct golden sun speculars & current glints
  water += directSunWater(V, N, sunVis, foamAlpha, fresnel);
  water = mix(water, foamColor, foamAlpha);

  // Soft shore alpha feather so water merges imperceptibly under snow banks & ice
  float edgeAlpha = smoothstep(0.0, 0.045, refrPath + 0.015);

  // Valley aerial perspective matching scene fog + golden forward scatter toward sun
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float sunHaze = pow(clamp(dot(viewDir, uSunDir), 0.0, 1.0), 3.0);
  vec3 fogTint = mix(uFogColor, vec3(1.38, 0.92, 0.52), sunHaze * 0.62);
  float fogFactor = 1.0 - exp(-pow(vViewDist * uFogDensity, 2.0));
  water = mix(water, fogTint, clamp(fogFactor, 0.0, 0.94));

  gl_FragColor = vec4(water, edgeAlpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export function buildValleyWater(scene, renderer, sunDir, sunLight, rocks, frothTex, width, height) {
  const disposables = [];

  const atlasTex = buildSurfaceAtlas();
  const wakeTex = buildBoulderWakeMap(rocks);
  disposables.push(atlasTex, wakeTex);

  const rtType = renderer.extensions.has('EXT_color_buffer_float')
    ? THREE.HalfFloatType
    : THREE.UnsignedByteType;

  const reflW = Math.max(256, Math.round(width * 0.35));
  const reflH = Math.max(144, Math.round(height * 0.35));
  const reflectionRT = new THREE.WebGLRenderTarget(reflW, reflH, {
    type: rtType,
    minFilter: THREE.LinearMipmapLinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: true,
    depthBuffer: true,
  });

  const refrW = Math.max(320, Math.round(width * 0.58));
  const refrH = Math.max(180, Math.round(height * 0.58));
  const refractionDepth = new THREE.DepthTexture(refrW, refrH, THREE.UnsignedIntType);
  const refractionRT = new THREE.WebGLRenderTarget(refrW, refrH, {
    type: rtType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    depthTexture: refractionDepth,
  });
  disposables.push(reflectionRT, refractionRT, refractionDepth);

  const mirrorCam = new THREE.PerspectiveCamera(46, width / height, 0.1, 800);
  mirrorCam.layers.enable(2); // Reduced spruce crowns for the reflection.
  const mirrorMatrix = new THREE.Matrix4();
  const dummyShadowTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  dummyShadowTex.needsUpdate = true;
  disposables.push(dummyShadowTex);

  const uniforms = {
    uTime: { value: 0 },
    uClipPlanes: { value: new THREE.Vector2(0.1, 800) },
    uSunDir: { value: sunDir.clone() },
    uSunColor: { value: new THREE.Color('#ffd296').multiplyScalar(1.85) },
    uFogColor: { value: new THREE.Color('#8ea9c4') },
    uFogDensity: { value: 0.0056 },
    uHasShadow: { value: 0 },
    uSunShadowMatrix: { value: new THREE.Matrix4() },
    uSunShadowMap: { value: dummyShadowTex },
    uMirrorMatrix: { value: mirrorMatrix },
    uAtlas: { value: atlasTex },
    uWakeMask: { value: wakeTex },
    uFrothMap: { value: frothTex },
    uReflection: { value: reflectionRT.texture },
    uRefraction: { value: refractionRT.texture },
    uRefractionDepth: { value: refractionDepth },
  };

  const geo = buildRiverMeshGeometry();
  const mat = new THREE.ShaderMaterial({
    vertexShader: WATER_VERTEX,
    fragmentShader: WATER_FRAGMENT,
    uniforms,
    transparent: true,
    depthWrite: true,
    depthTest: true,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'ValleySierraRiver';
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  scene.add(mesh);
  disposables.push(geo, mat);

  // While the player reads the start check the camera does not move.
  // Cache its bed and mirror. Surface waves and wakes still run at full rate.
  const lastView = new THREE.Matrix4();
  const lastProjection = new THREE.Matrix4();
  let haveView = false;
  function resize(w, h) {
    haveView = false;
    const rw = Math.max(256, Math.round(w * 0.35));
    const rh = Math.max(144, Math.round(h * 0.35));
    if (reflectionRT.width !== rw || reflectionRT.height !== rh) {
      reflectionRT.setSize(rw, rh);
    }
    const fw = Math.max(320, Math.round(w * 0.58));
    const fh = Math.max(180, Math.round(h * 0.58));
    if (refractionRT.width !== fw || refractionRT.height !== fh) {
      refractionRT.setSize(fw, fh);
    }
  }

  /**
   * Render Sierra Water planar mirror + bed refraction passes, then draw the scene.
   * Skips offscreen water passes automatically when the camera looks straight up
   * into the sky (`lying` view) for extra frame-time headroom!
   */
  const _camDir = new THREE.Vector3();
  function renderFrame(camera, time, target, hideDuringWaterPasses = [], hideDuringRefractionOnly = [], face = 0) {
    uniforms.uTime.value = time;
    uniforms.uClipPlanes.value.set(camera.near, camera.far);

    if (sunLight?.shadow?.map?.texture) {
      uniforms.uHasShadow.value = 1;
      uniforms.uSunShadowMap.value = sunLight.shadow.map.texture;
      uniforms.uSunShadowMatrix.value.copy(sunLight.shadow.matrix);
    } else {
      uniforms.uHasShadow.value = 0;
    }

    camera.getWorldDirection(_camDir);
    const waterVisible = camera.position.y > 0.05 && _camDir.y < 0.42;

    const reusable = haveView && lastView.equals(camera.matrixWorld)
      && lastProjection.equals(camera.projectionMatrix);
    mesh.visible = waterVisible;
    if (waterVisible && !reusable) {
      lastView.copy(camera.matrixWorld);
      lastProjection.copy(camera.projectionMatrix);
      haveView = true;
      mesh.visible = false;
      const prevVis = hideDuringWaterPasses.map((o) => {
        const v = o.visible;
        o.visible = false;
        return v;
      });

      const prevShadowAuto = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;

      // 1. Planar mirror reflection pass (linear HDR — includes spruces & mountains!)
      mirrorCam.fov = camera.fov;
      mirrorCam.aspect = camera.aspect;
      mirrorCam.near = camera.near;
      mirrorCam.far = camera.far;
      mirrorCam.updateProjectionMatrix();
      updateReflectedCamera(camera, mirrorCam, mirrorMatrix, riverLevel());
      renderer.setRenderTarget(reflectionRT);
      renderer.clear(true, true, false);
      renderer.render(scene, mirrorCam);

      // 2. Underwater bed & terrain refraction pass (skip above-water trees for huge GPU savings!)
      const prevRefrVis = hideDuringRefractionOnly.map((o) => {
        const v = o.visible;
        o.visible = false;
        return v;
      });
      renderer.setRenderTarget(refractionRT);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);

      for (let i = 0; i < hideDuringRefractionOnly.length; i += 1) {
        hideDuringRefractionOnly[i].visible = prevRefrVis[i];
      }
      renderer.shadowMap.autoUpdate = prevShadowAuto;
      for (let i = 0; i < hideDuringWaterPasses.length; i += 1) {
        hideDuringWaterPasses[i].visible = prevVis[i];
      }
      mesh.visible = true;
    }

    // 3. Full-resolution linear light for the atmospheric resolve.
    renderer.setRenderTarget(target,face);
    renderer.render(scene, camera);
    mesh.visible = true;
  }

  return {
    mesh,
    uniforms,
    resize,
    renderFrame,
    dispose() {
      mesh.removeFromParent();
      for (const d of disposables) d?.dispose?.();
    },
  };
}
