/**
 * Realistic snowy winter forest environment for Play Dead (`bear-close`):
 *   - Golden-hour winter sky dome with low sun behind-and-to-one-side
 *   - Baked PMREM environment cube reflecting sky, spruces, sun, and snowfield
 *     (for the bear's glossy cornea and wet nose reflections)
 *   - Out-of-focus dark boreal spruce boughs and snow-dusted winter treeline
 *     (pre-blurred bokeh cards matching shallow macro focus at ~30 cm)
 *   - Snowy river-bank horizon & foreground snow drift
 *   - Real falling snow with optical depth-of-field circle-of-confusion blur
 *   - Sunlit exhaled breath steam plumes curling from both bear nostrils
 */

import * as THREE from 'three';

function makeSeededRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const SKY_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAGMENT = /* glsl */ `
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
  float elev = clamp(d.y, -0.35, 1.0);

  // Crisp cold winter sky kept safely inside tone-mapping exposure range
  vec3 zenithCol = vec3(0.11, 0.24, 0.45);
  vec3 midSkyCol = vec3(0.32, 0.49, 0.68);
  vec3 horizonCool = vec3(0.62, 0.72, 0.80);
  vec3 horizonWarm = vec3(0.95, 0.74, 0.52);

  vec3 col = mix(horizonCool, midSkyCol, smoothstep(0.0, 0.38, elev));
  col = mix(col, zenithCol, smoothstep(0.32, 0.92, elev));

  // Low winter sun glow & atmospheric Mie scatter toward sun azimuth
  float sunCos = max(dot(d, normalize(uSunDir)), 0.0);
  float horizonBand = exp(-max(elev, 0.0) * 4.2);
  col = mix(col, horizonWarm, horizonBand * (0.28 + 0.65 * pow(sunCos, 2.2)));

  float mieWide = pow(sunCos, 6.0) * 0.42;
  float mieCore = pow(sunCos, 42.0) * 1.15;
  float sunDisk = smoothstep(0.9965, 0.9994, sunCos) * 2.6;
  col += vec3(1.0, 0.82, 0.56) * (mieWide + mieCore) + vec3(1.0, 0.94, 0.82) * sunDisk;

  // Soft out-of-focus winter cloud wisps high overhead
  if (elev > 0.02) {
    vec2 cloudUv = d.xz / (elev + 0.22) * 1.15;
    float c = skyFbm(cloudUv * vec2(1.0, 1.6) + vec2(2.4, -1.7));
    float cloudMask = smoothstep(0.48, 0.82, c) * smoothstep(0.02, 0.28, elev) * 0.48;
    vec3 cloudShade = mix(vec3(0.45, 0.57, 0.72), vec3(1.05, 0.84, 0.64), pow(sunCos, 2.4) * 0.85 + 0.15);
    col = mix(col, cloudShade, cloudMask);
  }

  // Below horizon: icy blue-white snowfield & dark winter river bank bounce (used by PMREM!)
  if (elev < 0.0) {
    float snowFade = smoothstep(0.0, -0.22, elev);
    vec3 snowBounce = vec3(0.48, 0.62, 0.78);
    col = mix(horizonCool * 0.85, snowBounce, snowFade);
  }

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Paint a softly defocused dark spruce silhouette texture on a canvas so
 * background conifers read with authentic shallow-DOF bokeh at 30 cm focus.
 */
function createBlurredSpruceTexture(seed = 11, blurPx = 14) {
  const w = 512;
  const h = 768;
  const raw = document.createElement('canvas');
  raw.width = w;
  raw.height = h;
  const rctx = raw.getContext('2d');
  const rng = makeSeededRng(seed);

  rctx.clearRect(0, 0, w, h);

  // Trunk
  rctx.fillStyle = '#0d1514';
  rctx.beginPath();
  rctx.moveTo(w * 0.485, h * 0.16);
  rctx.lineTo(w * 0.515, h * 0.16);
  rctx.lineTo(w * 0.535, h * 0.98);
  rctx.lineTo(w * 0.465, h * 0.98);
  rctx.closePath();
  rctx.fill();

  // Layered irregular boreal spruce boughs (dark blue-green pine + subtle snow caps)
  const tiers = 22;
  for (let i = 0; i < tiers; i += 1) {
    const f = i / (tiers - 1);
    const y = h * (0.12 + f * 0.80);
    const span = w * (0.07 + Math.pow(f, 0.82) * 0.38) * (0.85 + rng() * 0.3);
    const droop = 18 + f * 48;

    for (const side of [-1, 1]) {
      const subCount = 5 + Math.floor(f * 5);
      for (let s = 0; s < subCount; s += 1) {
        const u = (s + 0.4) / subCount;
        const bx = w * 0.5 + side * span * u * (0.75 + rng() * 0.35);
        const by = y + droop * u * u + (rng() - 0.5) * 20;
        const rx = (22 + f * 30) * (1.15 - u * 0.45);
        const ry = (11 + f * 15) * (0.8 + rng() * 0.4);

        const g = Math.floor(24 + rng() * 14);
        const b = Math.floor(27 + rng() * 14);
        rctx.fillStyle = `rgba(${Math.floor(12 + rng() * 10)}, ${g}, ${b}, 0.94)`;
        rctx.beginPath();
        rctx.ellipse(bx, by, rx, ry, side * (0.28 + rng() * 0.35), 0, Math.PI * 2);
        rctx.fill();

        // Delicate snow clump resting on top edge of some outer spruce boughs
        if (rng() > 0.52) {
          rctx.fillStyle = 'rgba(182, 206, 232, 0.52)';
          rctx.beginPath();
          rctx.ellipse(bx, by - ry * 0.42, rx * 0.62, ry * 0.38, side * 0.22, 0, Math.PI * 2);
          rctx.fill();
        }
      }
    }
  }

  // Apply optical lens blur + soft radial vignette so spruce card edges never show!
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d');
  octx.filter = `blur(${blurPx}px)`;
  octx.drawImage(raw, 0, 0);
  octx.filter = 'none';
  octx.globalCompositeOperation = 'destination-in';
  const mask = octx.createRadialGradient(w * 0.5, h * 0.54, w * 0.14, w * 0.5, h * 0.52, w * 0.48);
  mask.addColorStop(0.0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.72, 'rgba(255,255,255,0.92)');
  mask.addColorStop(1.0, 'rgba(255,255,255,0)');
  octx.fillStyle = mask;
  octx.fillRect(0, 0, w, h);
  octx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(out);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Soft overhanging bough silhouette texture for upper canopy framing when
 * lying on your back looking up into the winter trees.
 */
function createCanopyBoughTexture(seed = 27, blurPx = 18) {
  const w = 512;
  const h = 384;
  const raw = document.createElement('canvas');
  raw.width = w;
  raw.height = h;
  const rctx = raw.getContext('2d');
  const rng = makeSeededRng(seed);

  for (let i = 0; i < 42; i += 1) {
    const f = i / 41;
    const x = w * (0.06 + f * 0.88);
    const y = h * (0.48 + Math.sin(f * 3.1) * 0.14 + (rng() - 0.5) * 0.22);
    const rx = 34 + rng() * 36;
    const ry = 14 + rng() * 18;
    rctx.fillStyle = `rgba(${10 + Math.floor(rng() * 10)}, ${22 + Math.floor(rng() * 12)}, ${24 + Math.floor(rng() * 12)}, 0.86)`;
    rctx.beginPath();
    rctx.ellipse(x, y, rx, ry, (rng() - 0.5) * 0.8, 0, Math.PI * 2);
    rctx.fill();
    if (rng() > 0.62) {
      rctx.fillStyle = 'rgba(196, 214, 236, 0.42)';
      rctx.beginPath();
      rctx.ellipse(x, y - ry * 0.35, rx * 0.58, ry * 0.36, (rng() - 0.5) * 0.5, 0, Math.PI * 2);
      rctx.fill();
    }
  }

  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const octx = out.getContext('2d');
  octx.filter = `blur(${blurPx}px)`;
  octx.drawImage(raw, 0, 0);
  octx.filter = 'none';
  octx.globalCompositeOperation = 'destination-in';
  const mask = octx.createRadialGradient(w * 0.5, h * 0.5, h * 0.14, w * 0.5, h * 0.5, w * 0.48);
  mask.addColorStop(0.0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.68, 'rgba(255,255,255,0.9)');
  mask.addColorStop(1.0, 'rgba(255,255,255,0)');
  octx.fillStyle = mask;
  octx.fillRect(0, 0, w, h);
  octx.globalCompositeOperation = 'source-over';

  const tex = new THREE.CanvasTexture(out);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const SNOW_VERTEX = /* glsl */ `
attribute float aSize;
attribute float aSeed;

uniform float uFocusDist;
uniform float uPixelHeight;

varying float vBlur;
varying float vAlpha;
varying float vSunTint;
varying float vSeed;

void main() {
  vSeed = aSeed;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  float dist = max(-mvPos.z, 0.08);

  // Real shallow-DOF circle of confusion around focal plane (~0.30 m or ~0.15 m)
  float coc = abs(dist - uFocusDist) / max(dist, 0.14);
  float blur = clamp(coc * 0.95, 0.0, 1.0);
  vBlur = blur;

  // Base physical crystal size + optical bokeh enlargement when out of focus
  float worldRadius = aSize * (1.0 + blur * 4.8);
  float ptSize = (worldRadius * uPixelHeight) / dist;
  gl_PointSize = clamp(ptSize, 2.2, 68.0);

  // Conserve light intensity as circle expands into soft bokeh disc
  float nearFade = smoothstep(0.09, 0.16, dist);
  float farFade = smoothstep(7.5, 2.5, dist);
  vAlpha = mix(0.86, 0.24, blur) * nearFade * farFade;

  // Slight warm highlight on snowflakes drifting across the sunlit side of the sky
  vSunTint = smoothstep(-0.2, 0.9, normalize(position).x * 0.65 - normalize(position).z * 0.55);

  gl_Position = projectionMatrix * mvPos;
}
`;

const SNOW_FRAGMENT = /* glsl */ `
uniform vec3 uSunColor;
uniform vec3 uFillColor;

varying float vBlur;
varying float vAlpha;
varying float vSunTint;
varying float vSeed;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r = length(uv);
  if (r > 1.0) discard;

  // In-focus flakes: crisp irregular crystal edge; out-of-focus flakes: soft lens bokeh disc
  float angle = atan(uv.y, uv.x) + vSeed * 6.2831;
  float crystal = 1.0 + 0.12 * cos(angle * 6.0) * (1.0 - vBlur);
  float rn = r / crystal;

  float crispEdge = smoothstep(0.95, 0.28, rn);
  // Creamy lens bokeh has gentle radial falloff with faint bright aperture rim
  float bokehDisc = smoothstep(1.0, 0.62, rn) * (0.78 + 0.22 * smoothstep(0.45, 0.82, rn));
  float shape = mix(crispEdge, bokehDisc, vBlur);

  vec3 col = mix(vec3(0.82, 0.90, 0.98), vec3(1.0, 0.92, 0.80), vSunTint * 0.65);
  col = mix(col, uSunColor * 1.15, vSunTint * 0.28);

  float a = shape * vAlpha;
  if (a < 0.01) discard;

  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

const STEAM_VERTEX = /* glsl */ `
varying vec2 vUv;
varying float vCamDist;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vCamDist = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;

const STEAM_FRAGMENT = /* glsl */ `
uniform float uOpacity;
uniform float uAge;
uniform float uSeed;
uniform vec3 uSunColor;
uniform vec3 uFillColor;
uniform float uBacklight;

varying vec2 vUv;
varying float vCamDist;

float sHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

float sNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(sHash(i), sHash(i + vec2(1.0, 0.0)), u.x),
    mix(sHash(i + vec2(0.0, 1.0)), sHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float sFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * sNoise(p);
    p = p * 2.08 + vec2(4.7, 9.1);
    a *= 0.52;
  }
  return v;
}

void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float r = length(c);
  if (r > 1.0) discard;

  // Billowing curled translucent wisps (delicate winter breath, never flat grey discs!)
  vec2 drift = vec2(uSeed * 3.7, -uAge * 0.85);
  float n1 = sFbm(vUv * 3.6 + drift);
  float n2 = sFbm(vUv * 7.0 - drift * 1.5 + vec2(n1 * 0.95));
  float radial = pow(1.0 - r, 1.85);
  float wisps = smoothstep(0.24, 0.82, n2 * 0.68 + n1 * 0.42);
  float density = smoothstep(0.12, 0.72, radial * (0.48 + 0.92 * wisps));

  // Soft near-lens fade so steam at 15 cm never shows a hard near-plane clip
  float lensFade = smoothstep(0.055, 0.125, vCamDist);
  float alpha = density * uOpacity * lensFade;
  if (alpha < 0.004) discard;

  // Warm sunlit forward-scattering glow on curling steam edges + crisp icy blue-white core
  float edgeGlow = smoothstep(0.12, 0.80, r) * (0.48 + 0.52 * n1);
  vec3 coolVapor = mix(vec3(0.76, 0.86, 0.96), uFillColor * 1.15, 0.42);
  vec3 sunlitVapor = mix(vec3(1.0, 0.91, 0.72), uSunColor * 1.55, 0.72);
  vec3 col = mix(coolVapor, sunlitVapor, clamp(uBacklight * (0.56 + 0.52 * edgeGlow), 0.0, 1.0));

  gl_FragColor = vec4(col, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

/**
 * Create the complete realistic winter forest environment, lighting rig,
 * PMREM probe, depth-blurred snow, and backlit breath steam controller.
 */
export function buildWinterForestEnvironment(scene, renderer, sharedUniforms) {
  const disposables = [];
  const envGroup = new THREE.Group();
  envGroup.name = 'WinterForestEnv';
  scene.add(envGroup);

  // 1. Golden-hour winter sky dome (exempt from fog!)
  const skyGeo = new THREE.SphereGeometry(48, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    uniforms: {
      uSunDir: sharedUniforms.uSunDir,
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.renderOrder = -10;
  envGroup.add(skyDome);
  disposables.push(skyGeo, skyMat);

  // 2. Snowy clearing ground & subtle river-bank contour below the player
  const snowGroundGeo = new THREE.CircleGeometry(36, 36);
  const snowGroundMat = new THREE.MeshStandardMaterial({
    color: '#c9daf0',
    roughness: 0.92,
    metalness: 0.0,
    envMapIntensity: 0.25,
  });
  const snowGround = new THREE.Mesh(snowGroundGeo, snowGroundMat);
  snowGround.rotation.x = -Math.PI / 2;
  snowGround.position.y = -0.02;
  snowGround.receiveShadow = true;
  envGroup.add(snowGround);
  disposables.push(snowGroundGeo, snowGroundMat);

  // Dark frozen river ribbon along distant bank (visible as a subtle tonal break near horizon)
  const riverGeo = new THREE.PlaneGeometry(34, 4.2);
  const riverMat = new THREE.MeshStandardMaterial({
    color: '#1b2f42',
    roughness: 0.28,
    metalness: 0.08,
    envMapIntensity: 0.8,
  });
  const river = new THREE.Mesh(riverGeo, riverMat);
  river.rotation.x = -Math.PI / 2;
  river.position.set(0, -0.005, -13.5);
  envGroup.add(river);
  disposables.push(riverGeo, riverMat);

  // 3. Out-of-focus dark boreal spruce shapes encircling the snowy clearing
  //    AND overhead canopy boughs so looking UP from the snow never sees an empty sky!
  const spruceTexA = createBlurredSpruceTexture(101, 13);
  const spruceTexB = createBlurredSpruceTexture(207, 17);
  const boughTexA = createCanopyBoughTexture(313, 18);
  const boughTexB = createCanopyBoughTexture(419, 24);
  disposables.push(spruceTexA, spruceTexB, boughTexA, boughTexB);

  const spruceCardGeo = new THREE.PlaneGeometry(1, 1);
  disposables.push(spruceCardGeo);

  const rng = makeSeededRng(7719);
  const treeMatA = new THREE.MeshBasicMaterial({
    map: spruceTexA,
    color: '#9bb2c2', // cool winter atmospheric tint over dark pine silhouettes
    transparent: true,
    opacity: 0.95,
    depthWrite: false,
    fog: true,
    side: THREE.DoubleSide,
  });
  const treeMatB = new THREE.MeshBasicMaterial({
    map: spruceTexB,
    color: '#b8c8d8', // slightly mistier far ring
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
    fog: true,
    side: THREE.DoubleSide,
  });
  const boughMatA = new THREE.MeshBasicMaterial({
    map: boughTexA,
    color: '#8ca3b5',
    transparent: true,
    opacity: 0.90,
    depthWrite: false,
    fog: true,
    side: THREE.DoubleSide,
  });
  const boughMatB = new THREE.MeshBasicMaterial({
    map: boughTexB,
    color: '#c9bba8', // subtle warm sunlit mist through upper boughs near sun!
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    fog: true,
    side: THREE.DoubleSide,
  });
  disposables.push(treeMatA, treeMatB, boughMatA, boughMatB);

  // Full 360-degree spruce forest ring around clearing (denser behind the bear, leaving
  // an intentional sun-shaft gap behind-right so the low winter sun glows past the bear's fur!)
  const ringConfigs = [
    { count: 16, distMin: 7.5, distMax: 11.5, hMin: 9.5, hMax: 13.5, mat: treeMatA },
    { count: 22, distMin: 13.0, distMax: 19.5, hMin: 13.0, hMax: 18.5, mat: treeMatB },
  ];

  for (const cfg of ringConfigs) {
    for (let i = 0; i < cfg.count; i += 1) {
      const angle = (i / cfg.count) * Math.PI * 2 + (rng() - 0.5) * 0.24;
      // Leave a natural sun break around azimuth ~2.45 rad (behind-right of bear)
      const sunGap = Math.abs(Math.atan2(Math.sin(angle - 2.48), Math.cos(angle - 2.48)));
      if (sunGap < 0.22 && cfg.distMin < 12) continue;

      const dist = cfg.distMin + rng() * (cfg.distMax - cfg.distMin);
      const h = cfg.hMin + rng() * (cfg.hMax - cfg.hMin);
      const w = h * (0.58 + rng() * 0.16);
      const card = new THREE.Mesh(spruceCardGeo, cfg.mat);
      card.position.set(Math.sin(angle) * dist, h * 0.44 - 0.5, Math.cos(angle) * dist);
      card.scale.set(w, h, 1);
      card.lookAt(0, card.position.y * 0.55, 1.0);
      envGroup.add(card);
    }
  }

  // Overhead out-of-focus dark spruce boughs framing the sky directly behind/above the bear's head!
  const canopySpecs = [
    // Upper-left dark spruce frame
    { pos: [-3.4, 5.2, -2.6], scale: [5.4, 3.6, 1], rotZ: -0.35, mat: boughMatA },
    { pos: [-4.8, 4.4, -0.8], scale: [5.0, 3.3, 1], rotZ: -0.52, mat: boughMatA },
    { pos: [-1.8, 6.4, -4.4], scale: [5.8, 3.4, 1], rotZ: -0.18, mat: boughMatA },
    // Upper-right sunlit spruce edge (slightly thinner so low golden sun bleeds through!)
    { pos: [3.8, 5.6, -2.4], scale: [4.8, 3.0, 1], rotZ: 0.34, mat: boughMatB },
    { pos: [4.9, 4.3, -0.4], scale: [4.6, 2.9, 1], rotZ: 0.48, mat: boughMatA },
    // High behind-bear pine crown edge
    { pos: [0.4, 7.2, -5.8], scale: [6.4, 3.5, 1], rotZ: 0.08, mat: boughMatB },
    // Extra framing for three-quarter angle (looking toward -X/-Z)
    { pos: [-5.4, 4.8, 1.8], scale: [5.2, 3.4, 1], rotZ: -0.25, mat: boughMatA },
    { pos: [5.4, 4.9, 1.6], scale: [5.0, 3.2, 1], rotZ: 0.28, mat: boughMatA },
  ];
  for (const b of canopySpecs) {
    const mesh = new THREE.Mesh(spruceCardGeo, b.mat);
    mesh.position.set(b.pos[0], b.pos[1], b.pos[2]);
    mesh.scale.set(b.scale[0], b.scale[1], 1);
    mesh.lookAt(0, 0.85, 1.25);
    mesh.rotateZ(b.rotZ);
    envGroup.add(mesh);
  }

  // 4. Bake a real PMREM environment map of the winter sky + spruces + snowfield
  //    so the bear's cornea & wet nose reflect this exact place!
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const cubeRT = new THREE.WebGLCubeRenderTarget(128, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cubeCam = new THREE.CubeCamera(0.1, 60, cubeRT);
  cubeCam.position.set(0, 1.05, 1.15);
  cubeCam.update(renderer, scene);
  const envPMREM = pmrem.fromCubemap(cubeRT.texture);
  scene.environment = envPMREM.texture;
  cubeRT.dispose();
  pmrem.dispose();
  disposables.push(envPMREM);

  // 5. Real falling snow with optical circle-of-confusion depth blur
  const snowCount = 340;
  const snowPos = new Float32Array(snowCount * 3);
  const snowSizes = new Float32Array(snowCount);
  const snowSeeds = new Float32Array(snowCount);
  const snowSpeeds = new Float32Array(snowCount);
  const snowDrift = new Float32Array(snowCount);

  for (let i = 0; i < snowCount; i += 1) {
    // Concentrate a portion near the bear's head (0.4..2.4 m) and spread rest through canopy
    const nearLayer = i < 150;
    const radius = nearLayer ? 0.45 + rng() * 1.9 : 2.0 + rng() * 5.2;
    const theta = rng() * Math.PI * 2;
    snowPos[i * 3] = Math.cos(theta) * radius;
    snowPos[i * 3 + 1] = 0.25 + rng() * (nearLayer ? 2.6 : 5.4);
    snowPos[i * 3 + 2] = 0.8 + Math.sin(theta) * radius;
    snowSizes[i] = 0.0028 + rng() * 0.0046;
    snowSeeds[i] = rng();
    snowSpeeds[i] = 0.22 + rng() * 0.34;
    snowDrift[i] = rng() * Math.PI * 2;
  }

  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  snowGeo.setAttribute('aSize', new THREE.BufferAttribute(snowSizes, 1));
  snowGeo.setAttribute('aSeed', new THREE.BufferAttribute(snowSeeds, 1));

  const snowUniforms = {
    uFocusDist: { value: 0.32 },
    uPixelHeight: { value: 1080 },
    uSunColor: sharedUniforms.uSunColor,
    uFillColor: sharedUniforms.uFillColor,
  };
  const snowMat = new THREE.ShaderMaterial({
    vertexShader: SNOW_VERTEX,
    fragmentShader: SNOW_FRAGMENT,
    uniforms: snowUniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
  });
  const snowPoints = new THREE.Points(snowGeo, snowMat);
  snowPoints.frustumCulled = false;
  snowPoints.renderOrder = 10;
  envGroup.add(snowPoints);
  disposables.push(snowGeo, snowMat);

  // 6. Sunlit breath steam plumes curling gently from the bear's twin nostrils
  const steamGeo = new THREE.PlaneGeometry(1, 1);
  disposables.push(steamGeo);
  const steamPool = [];
  const STEAM_COUNT = 26;
  for (let i = 0; i < STEAM_COUNT; i += 1) {
    const mat = new THREE.ShaderMaterial({
      vertexShader: STEAM_VERTEX,
      fragmentShader: STEAM_FRAGMENT,
      uniforms: {
        uOpacity: { value: 0 },
        uAge: { value: 0 },
        uSeed: { value: (i * 0.371) % 1 },
        uSunColor: sharedUniforms.uSunColor,
        uFillColor: sharedUniforms.uFillColor,
        uBacklight: { value: 0.82 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(steamGeo, mat);
    mesh.visible = false;
    mesh.renderOrder = 8;
    mesh.frustumCulled = false;
    envGroup.add(mesh);
    disposables.push(mat);
    steamPool.push({
      mesh,
      mat,
      active: false,
      age: 0,
      life: 1.4,
      baseScale: 0.08,
      peakOpacity: 0.32,
      vel: new THREE.Vector3(),
      rotZ: 0,
      rotSpeed: 0,
    });
  }

  let steamRngState = 9001;
  const steamRand = () => {
    steamRngState = (steamRngState * 1664525 + 1013904223) >>> 0;
    return steamRngState / 4294967296;
  };

  function resetSteam() {
    steamRngState = 9001;
    for (const p of steamPool) {
      p.active = false;
      p.mesh.visible = false;
      p.mat.uniforms.uOpacity.value = 0;
    }
  }

  function emitNostrilPuff(origin, dir, intensity = 1.0) {
    for (const p of steamPool) {
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.life = 1.25 + steamRand() * 0.50;
      p.baseScale = (0.048 + steamRand() * 0.028) * (0.88 + 0.25 * intensity);
      p.peakOpacity = (0.34 + steamRand() * 0.15) * intensity;
      p.rotZ = steamRand() * Math.PI * 2;
      p.rotSpeed = (steamRand() - 0.5) * 0.75;
      p.mesh.position.copy(origin);
      p.vel.copy(dir).multiplyScalar(0.19 + steamRand() * 0.09);
      p.vel.x += (steamRand() - 0.5) * 0.04;
      p.vel.y += (steamRand() - 0.5) * 0.025;
      p.vel.z += (steamRand() - 0.5) * 0.03;
      p.mesh.scale.setScalar(p.baseScale * 0.36);
      p.mesh.visible = true;
      return;
    }
  }

  function updateEnvironment(dt, time, camera, focusDist, pixelHeight) {
    snowUniforms.uFocusDist.value = focusDist;
    snowUniforms.uPixelHeight.value = pixelHeight;

    // Deterministic gentle snow fall & winter wind swirl
    const posAttr = snowGeo.attributes.position;
    for (let i = 0; i < snowCount; i += 1) {
      const nearLayer = i < 150;
      let y = posAttr.getY(i) - snowSpeeds[i] * dt;
      let x = posAttr.getX(i) + (Math.sin(time * 0.85 + snowDrift[i]) * 0.11 + 0.045) * dt;
      let z = posAttr.getZ(i) + Math.cos(time * 0.65 + snowDrift[i] * 1.3) * 0.06 * dt;
      if (y < 0.02) {
        y = nearLayer ? 2.45 : 5.25;
        x = ((i * 73.13) % 1 - 0.5) * (nearLayer ? 4.2 : 11.0);
        z = 0.8 + (((i * 31.7) % 1) - 0.5) * (nearLayer ? 4.0 : 10.5);
      }
      posAttr.setXYZ(i, x, y, z);
    }
    posAttr.needsUpdate = true;

    // Update billowing backlit breath steam plumes (billboarded toward camera)
    const camQuat = camera.quaternion;
    for (const p of steamPool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.mesh.visible = false;
        continue;
      }
      const u = p.age / p.life;
      // Air drag + gentle buoyant rise as warm breath cools & drifts sideways in winter breeze
      p.vel.multiplyScalar(Math.exp(-1.55 * dt));
      p.vel.y += 0.045 * dt;
      p.vel.x += 0.022 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);

      const scale = p.baseScale * (0.38 + Math.pow(u, 0.78) * 2.25);
      p.mesh.scale.setScalar(scale);
      p.mesh.quaternion.copy(camQuat);
      p.rotZ += p.rotSpeed * dt;
      p.mesh.rotateZ(p.rotZ);

      const fadeIn = Math.min(1, u * 5.6);
      const fadeOut = Math.pow(1 - u, 1.65);
      p.mat.uniforms.uOpacity.value = fadeIn * fadeOut * p.peakOpacity;
      p.mat.uniforms.uAge.value = p.age;
    }
  }

  function dispose() {
    scene.environment = null;
    envGroup.removeFromParent();
    for (const d of disposables) {
      d?.dispose?.();
    }
  }

  return {
    envGroup,
    envTexture: envPMREM.texture,
    emitNostrilPuff,
    resetSteam,
    update: updateEnvironment,
    dispose,
  };
}
