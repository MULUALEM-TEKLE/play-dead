/**
 * Winter sky dome (matching src/scene/bear-close-env.mjs colour & sun direction),
 * distant snow-capped alpine mountain range, and PMREM probe for `--scene valley`.
 */

import * as THREE from 'three';
import { fbm2D, smoothstep } from './valley-geo.mjs';

const VALLEY_SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// Directly preserves bear-close-env.mjs sky colours, cold zenith, amber sun glow,
// cloud mist wisps, and solar halo/disc while keeping the horizon open for 3D mountains.
const VALLEY_SKY_FRAGMENT = /* glsl */ `
uniform vec3 uSunDir;
varying vec3 vDir;

float skyHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}

float skyNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(skyHash(i), skyHash(i + vec2(1.0, 0.0)), u.x),
    mix(skyHash(i + vec2(0.0, 1.0)), skyHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float skyFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * skyNoise(p);
    p = p * 2.05 + vec2(13.2, 7.8);
    a *= 0.5;
  }
  return v;
}

void main() {
  vec3 d = normalize(vDir);
  float elev = max(0.0, d.y);
  float cosSun = clamp(dot(d, uSunDir), 0.0, 1.0);
  float theta = length(d - uSunDir);
  float glow = pow(cosSun, 4.2);

  // Exact bear-close winter sky palette: rich deep alpine blue zenith, golden-amber low sun
  vec3 cold = mix(vec3(0.84, 0.98, 1.16), vec3(0.14, 0.31, 0.58), smoothstep(0.03, 0.85, elev));
  vec3 amber = mix(vec3(2.85, 1.56, 0.56), vec3(0.66, 0.60, 0.67), smoothstep(0.26, 0.86, elev));
  vec3 sky = mix(cold, amber, glow);

  // Subtle high-altitude winter cirrus & valley haze streaks
  vec2 projected = d.xz / (0.14 + elev);
  float mist = skyFbm(projected * vec2(1.35, 2.9));
  float wisps = smoothstep(0.42, 0.78, mist) * smoothstep(0.02, 0.24, elev) * (1.0 - smoothstep(0.55, 0.92, elev));
  vec3 cloudTint = mix(vec3(0.92, 1.02, 1.16), vec3(2.35, 1.48, 0.72), pow(cosSun, 2.2));
  sky = mix(sky, cloudTint, wisps * 0.30);
  sky *= 0.88 + 0.22 * mist;

  // Golden low-sun forward-scattering band near horizon on the sun side
  float horizBand = exp(-elev * 6.2) * pow(max(0.0, dot(normalize(vec2(d.x, d.z) + 1e-5), normalize(uSunDir.xz))), 2.0);
  sky += vec3(1.32, 0.72, 0.26) * horizBand * 0.65;

  // Solar halo & crisp disc (bear-close proportions)
  float halo = 0.48 * exp(-5.4 * theta) + 1.75 * exp(-22.0 * theta);
  float disk = 1.0 - smoothstep(0.013, 0.024, theta);
  vec3 col = sky + vec3(1.0, 0.50, 0.13) * (halo * 4.1 + 20.0 * disk);

  // Below horizon: cool winter snow-bounce nadir for IBL reflections
  col = mix(col, vec3(0.55, 0.68, 0.86), 1.0 - smoothstep(-0.06, 0.008, d.y));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const MOUNTAIN_VERTEX = /* glsl */ `
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vSnowMask;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  vSnowMask = color.r;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const MOUNTAIN_FRAGMENT = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uFillColor;
uniform sampler2D uCliffMap;
uniform sampler2D uCliffNorm;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
varying float vSnowMask;

vec3 triSample(sampler2D tex, vec3 p, vec3 w) {
  return texture2D(tex, p.zy).rgb * w.x
       + texture2D(tex, p.xz).rgb * w.y
       + texture2D(tex, p.xy).rgb * w.z;
}

void main() {
  vec3 geomN = normalize(vWorldNormal);
  float dist = length(cameraPosition - vWorldPos);

  // Triplanar alpine granite cliff detail + normal relief so mountain faces read craggy & real!
  vec3 w = pow(abs(geomN), vec3(4.0));
  w /= max(0.001, w.x + w.y + w.z);
  vec3 cliffRaw = triSample(uCliffMap, vWorldPos * 0.026, w);
  vec3 cliffN = triSample(uCliffNorm, vWorldPos * 0.026, w) * 2.0 - 1.0;
  vec3 cliffMacro = triSample(uCliffMap, vWorldPos * 0.0065 + vec3(1.7, 0.4, 2.3), w);
  vec3 N = normalize(geomN + cliffN * 0.42);

  float lum = dot(cliffRaw * 0.65 + cliffMacro * 0.35, vec3(0.299, 0.587, 0.114));
  // Rich dark alpine granite-slate cliffs contrasting crisply against bright snowfields!
  vec3 rockAlbedo = mix(cliffRaw, vec3(lum), 0.52) * vec3(0.18, 0.24, 0.34);

  // Sculpted winter alpine snow: clings to ledges, couloirs, upper slopes & horizontal strata!
  float up = N.y;
  float strata = sin(vWorldPos.y * 0.38 + cliffMacro.r * 5.2 + vWorldPos.x * 0.03) * 0.16;
  float couloir = smoothstep(0.42, 0.76, cliffMacro.g);
  float elevFactor = smoothstep(12.0, 56.0, vWorldPos.y);
  float snowCov = smoothstep(
    0.34 - 0.14 * elevFactor,
    0.58 - 0.08 * elevFactor,
    up + (vSnowMask - 0.45) * 0.38 + (lum - 0.46) * 0.32 + strata + couloir * 0.18
  );
  snowCov *= smoothstep(0.14, 0.38, geomN.y + (lum - 0.45) * 0.25);

  vec3 snowAlbedo = vec3(0.92, 0.96, 1.00);
  vec3 albedo = mix(rockAlbedo, snowAlbedo, snowCov);

  // Raking golden alpenglow on sun-grazed eastern ridges vs crisp cold alpine-blue shadow faces!
  float ndl = max(0.0, dot(N, uSunDir));
  float sideRim = max(0.0, dot(N, normalize(vec3(0.76, 0.48, 0.44))));
  vec3 sunLight = uSunColor * (pow(ndl, 0.9) * 1.15 + pow(sideRim, 1.6) * 0.65);
  vec3 skyFill = mix(vec3(0.12, 0.24, 0.46), vec3(0.42, 0.62, 0.88), 0.5 + 0.5 * N.y) * uFillColor;
  vec3 lit = albedo * (sunLight + skyFill * (0.78 + 0.28 * snowCov));

  // Crisp alpine blue-gold atmospheric perspective (never turns shaded rock muddy brown!)
  vec3 viewDir = normalize(vWorldPos - cameraPosition);
  float sunAlign = pow(clamp(dot(viewDir, uSunDir), 0.0, 1.0), 3.6);
  vec3 coldHaze = vec3(0.54, 0.70, 0.90);
  vec3 warmHaze = vec3(1.42, 1.02, 0.64);
  vec3 hazeColor = mix(coldHaze, warmHaze, sunAlign * 0.55);

  float baseMist = exp(-max(0.0, vWorldPos.y - 6.0) * 0.032);
  float distFog = 1.0 - exp(-max(0.0, dist - 165.0) * (0.0008 + 0.0034 * baseMist));
  vec3 col = mix(lit, hazeColor, clamp(distFog * 0.48, 0.0, 0.50));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function ridgedNoise(x, z) {
  let sum = 0;
  let amp = 0.52;
  let freq = 1.0;
  let weight = 1.0;
  for (let i = 0; i < 6; i += 1) {
    const n = 1.0 - Math.abs(fbm2D(x * freq + i * 7.1, z * freq - i * 5.3, 1));
    const ridge = n * n * weight;
    weight = Math.min(1, Math.max(0.18, ridge * 1.55));
    sum += ridge * amp;
    freq *= 2.12;
    amp *= 0.49;
  }
  return sum;
}

/**
 * Build high-detail jagged snow-and-granite alpine peaks framing the river valley.
 * Keeps the hero massif summit cleanly framed inside `wide` (never cut off at top edge!)
 * while preserving an open golden-sun pass to the upper right.
 */
function buildMountainRange(sunDir, cliffTex, cliffNormTex) {
  const group = new THREE.Group();
  group.name = 'DistantAlpineMountains';
  const disposables = [];

  const mat = new THREE.ShaderMaterial({
    vertexShader: MOUNTAIN_VERTEX,
    fragmentShader: MOUNTAIN_FRAGMENT,
    uniforms: {
      uSunDir: { value: sunDir.clone() },
      uSunColor: { value: new THREE.Color('#ffd093').multiplyScalar(2.05) },
      uFillColor: { value: new THREE.Color('#7caae0').multiplyScalar(1.0) },
      uCliffMap: { value: cliffTex },
      uCliffNorm: { value: cliffNormTex },
    },
    vertexColors: true,
    fog: false,
  });
  disposables.push(mat);

  // High-resolution hero massif centered directly up the -Z valley pass (craggy jagged peaks!)
  {
    const nx = 140;
    const nz = 48;
    const positions = new Float32Array((nx + 1) * (nz + 1) * 3);
    const colors = new Float32Array((nx + 1) * (nz + 1) * 3);
    const indices = [];

    for (let j = 0; j <= nz; j += 1) {
      const v = j / nz; // 0 = near foot (z=-190), 1 = far drop (z=-360)
      const z = -195 - v * 175;
      const ridgeEnv = Math.pow(Math.sin(v * Math.PI), 0.78);
      for (let i = 0; i <= nx; i += 1) {
        const u = i / nx;
        const x = -245 + u * 490;

        // Sharp craggy Sierra/Dolomite ridged peaks with sculpted twin summits & col!
        const rMain = ridgedNoise(x * 0.015 + 2.3, z * 0.015 - 1.4);
        const rCrag = ridgedNoise(x * 0.044 - 5.1, z * 0.044 + 3.8);
        const detail = fbm2D(x * 0.085, z * 0.085, 3);

        // Two sculptural jagged alpine peaks framing the river pass (cleanly below top frame edge!)
        const peakLeft = Math.exp(-(((x + 56) / 46) ** 2) - (((z + 275) / 50) ** 2)) * 56;
        const peakCenter = Math.exp(-(((x + 10) / 30) ** 2) - (((z + 295) / 46) ** 2)) * 46;
        const peakRight = Math.exp(-(((x - 82) / 52) ** 2) - (((z + 285) / 52) ** 2)) * 50;
        // Saddle pass to the upper-right so golden sun light pours cleanly through
        const sunPass = 1.0 - 0.44 * Math.exp(-(((x - 36) / 36) ** 2));

        let h =
          ridgeEnv * ((14 + rMain * 34 + rCrag * 18) * sunPass + peakLeft + peakCenter + peakRight) +
          detail * 4.8 * ridgeEnv;
        if (j === 0 || j === nz || i === 0 || i === nx) h = -18;
        else h -= 8;

        const idx = j * (nx + 1) + i;
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = h;
        positions[idx * 3 + 2] = z;

        const snowSeed = Math.min(1, Math.max(0, 0.46 + 0.45 * detail + 0.25 * rCrag));
        colors[idx * 3] = snowSeed;
        colors[idx * 3 + 1] = snowSeed;
        colors[idx * 3 + 2] = snowSeed;
      }
    }

    for (let j = 0; j < nz; j += 1) {
      for (let i = 0; i < nx; i += 1) {
        const a = j * (nx + 1) + i;
        const b = a + 1;
        const c = a + (nx + 1);
        const d = c + 1;
        indices.push(a, b, c, b, d, c);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(geo);
  }

  // Subtle surrounding horizon mountain ring for 360° reflections & flanking valley shoulders
  {
    const segU = 140;
    const segV = 16;
    const cols = segU + 1;
    const rows = segV + 1;
    const positions = new Float32Array(cols * rows * 3);
    const colors = new Float32Array(cols * rows * 3);
    const indices = [];

    for (let j = 0; j < rows; j += 1) {
      const v = j / segV;
      const ridgeEnv = Math.sin(v * Math.PI);
      const radOff = (v - 0.45) * 115;
      for (let i = 0; i < cols; i += 1) {
        const u = i / segU;
        const angle = u * Math.PI * 2;
        const x = Math.cos(angle) * (340 + radOff);
        const z = -90 - Math.sin(angle) * (320 + radOff);
        const rn = ridgedNoise(x * 0.012 + 4.3, z * 0.012 - 2.9);
        const detail = fbm2D(x * 0.04, z * 0.04, 2);
        // Keep low behind the hero massif (-Z) so the sculpted hero massif owns the skyline
        const frontMask = 1.0 - 0.68 * Math.exp(-(((Math.sin(angle) - 1.0) / 0.35) ** 2));
        let h = ridgeEnv * (28 + rn * 58) * frontMask - 10;
        if (j === 0 || j === rows - 1) h = -20;

        const idx = j * cols + i;
        positions[idx * 3] = x;
        positions[idx * 3 + 1] = h;
        positions[idx * 3 + 2] = z;
        const sv = Math.min(1, Math.max(0, 0.5 + 0.4 * detail));
        colors[idx * 3] = sv;
        colors[idx * 3 + 1] = sv;
        colors[idx * 3 + 2] = sv;
      }
    }
    for (let j = 0; j < segV; j += 1) {
      for (let i = 0; i < segU; i += 1) {
        const a = j * cols + i;
        const b = a + 1;
        const c = a + cols;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    group.add(mesh);
    disposables.push(geo);
  }

  return { group, disposables };
}

/**
 * Create the golden-hour winter sky dome, distant snow peaks, and PMREM probe.
 */
export function buildValleySky(scene, renderer, sunDir, cliffTex, cliffNormTex) {
  const disposables = [];
  const group = new THREE.Group();
  group.name = 'ValleySkyAndMountains';

  const skyGeo = new THREE.SphereGeometry(620, 40, 24);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: VALLEY_SKY_VERTEX,
    fragmentShader: VALLEY_SKY_FRAGMENT,
    uniforms: {
      uSunDir: { value: sunDir.clone() },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.renderOrder = -10;
  skyDome.frustumCulled = false;
  group.add(skyDome);
  disposables.push(skyGeo, skyMat);

  const mountains = buildMountainRange(sunDir, cliffTex, cliffNormTex);
  group.add(mountains.group);
  disposables.push(...mountains.disposables);

  scene.add(group);

  // Bake PMREM environment cubemap from sky + mountains so snow, ice, and wet rock
  // reflect the exact golden-hour winter atmosphere.
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileCubemapShader();
  const cubeRT = new THREE.WebGLCubeRenderTarget(256, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cubeCam = new THREE.CubeCamera(1, 750, cubeRT);
  cubeCam.position.set(0, 6, 0);
  cubeCam.update(renderer, scene);
  const envPMREM = pmrem.fromCubemap(cubeRT.texture);
  scene.environment = envPMREM.texture;
  pmrem.dispose();
  disposables.push(cubeRT, envPMREM);

  return {
    group,
    skyDome,
    mountains: mountains.group,
    envTexture: envPMREM.texture,
    dispose() {
      scene.environment = null;
      group.removeFromParent();
      for (const d of disposables) d?.dispose?.();
    },
  };
}
