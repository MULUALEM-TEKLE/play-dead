/**
 * Realistic snowy winter forest environment for Play Dead (`bear-close`):
 *   - Golden-hour winter sky dome with low sun behind-and-to-one-side
 *   - Baked PMREM environment cube reflecting sky, spruces, sun, and snowfield
 *     (for the bear’s corneas and winter light)
 *   - Out-of-focus dark boreal spruce boughs and snow-dusted winter treeline
 *     (one cylindrical sky panorama seen from snow level)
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
uniform sampler2D uTrees;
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
  float elev = max(0.,d.y);
  float cosSun = clamp(dot(d,uSunDir),0.,1.);
  float theta = length(d - uSunDir);
  float glow = pow(cosSun, 5.0);
  vec3 cold = mix(vec3(1.23,1.36,1.48), vec3(0.19,0.36,0.60), smoothstep(0.04,0.95,elev));
  vec3 amber = mix(vec3(2.85,1.62,0.59), vec3(0.66,0.61,0.67), smoothstep(0.3,0.87,elev));
  vec3 sky = mix(cold,amber,glow);
  vec2 projected = d.xz / (0.12+elev);
  float mist = skyFbm(projected * vec2(1.4,3.1));
  sky *= 0.86 + 0.34*mist;

  float azimuth = atan(d.x,-d.z) / 6.2831853 + 0.5;
  float slope = d.y / max(0.005,length(d.xz));
  vec4 pine = texture2D(uTrees,vec2(azimuth,1.0 - slope/1.38));
  pine.a *= 1.0 - smoothstep(1.32,1.38,slope);
  vec3 forest = pine.rgb + vec3(0.009,0.016,0.026);
  forest += vec3(0.27,0.15,0.06) * glow * (0.16 + pine.r);
  vec3 col = mix(sky,forest,pine.a);
  // Low amber haze carries through the gaps. The disc itself stays behind
  // the trees. Keep a cold strip of snow visible below the treeline.
  float halo = 0.48*exp(-6.*theta) + 1.8*exp(-23.*theta);
  float disk = (1. - smoothstep(0.013,0.024,theta)) * (1.-pine.a);
  col += vec3(1.,0.49,0.12)*(halo*4.3 + 22.*disk);
  col = mix(col,vec3(0.69,0.82,1.04),1.-smoothstep(-0.054,0.006,d.y));
  gl_FragColor = vec4(col,1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Paint all three distances into a cylindrical panorama once. At this
// camera scale even the nearest treeline has negligible parallax. The sky
// and corneas now sample the same trees, and no translucent cards overlap.
function makeSpruces() {
  const width = 6144;
  const height = 1152;
  const rnd = makeSeededRng(9031);
  const canvas = () => {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    return c;
  };
  const scene = canvas();
  const layer = canvas();
  const ctx = layer.getContext('2d');
  const dest = scene.getContext('2d');

  function spruce(x, h, base, dark, snow) {
    const lean = (rnd() - 0.5) * h * 0.115;
    const span = h * (0.117 + rnd() * 0.113);
    const tiers = 27 + Math.floor(rnd() * 19);
    const top = base - h;
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(x - h*0.012, base);
    ctx.lineTo(x + lean, top);
    ctx.lineTo(x + h*0.012, base);
    ctx.fill();
    for (let i = 0; i < tiers; i++) {
      const t = (i + 0.46 + (rnd()-0.5)*0.72) / tiers;
      const stem = x + lean * (1-t);
      const y = top + t*h;
      for (const sign of [-1,1]) {
        const len = span * Math.pow(t,0.79) * (0.42 + rnd() * 0.85);
        const drop = (0.08 + rnd() * 0.47) * len;
        const lift = (0.12 + rnd() * 0.25) * len;
        const steps = Math.floor(6 + 19*t);
        for (let j = 0; j <= steps; j++) {
          const a = j / steps;
          const px = stem + sign * a*len;
          const py = y + a*drop - lift*a*a*a + (rnd()-0.5)*h*0.015;
          const reach = h * (0.010 + 0.044 * (1.0-a)) * (0.5 + rnd());
          const half = h * (0.003 + 0.008*t) * (0.5 + rnd());
          ctx.fillStyle = dark;
          ctx.beginPath();
          ctx.moveTo(px - half, py);
          ctx.lineTo(px + half, py - 0.15*reach);
          ctx.lineTo(px + sign * (0.35 + rnd()*0.8) * reach, py + reach);
          ctx.fill();
          if (rnd() < 0.51) {
            ctx.fillStyle = snow;
            ctx.beginPath();
            ctx.ellipse(px, py - 0.08*reach, half*1.8, half*0.66, sign*0.17, 0, Math.PI*2);
            ctx.fill();
          }
        }
      }
    }
  }

  // Height is the tangent of the elevation angle. Leave a break in the
  // trees to the right, where the sun can graze the bear's guard hairs.
  for (const [count, min, variation, blur, green, snow] of [
    [186, 0.29, 0.35, 5.6, '#8799a5', '#c3d2db'],
    [112, 0.39, 0.54, 3.9, '#435968', '#8ca6b8'],
    [58, 0.60, 0.74, 3.1, '#172e38', '#566f7c'],
  ]) {
    ctx.clearRect(0,0,width,height);
    for (let i = 0; i < count; i++) {
      const x = (i + rnd() * 0.82) / count * width;
      const angle = (x / width - 0.5) * 2 * Math.PI;
      const clearing = THREE.MathUtils.smoothstep(Math.abs(angle - 0.362),0.02,0.245);
      const h = (min + rnd() * variation) * (0.35 + 0.65 * clearing);
      const base = height * (1.01 + rnd() * 0.039);
      const treeHeight = h * height / 1.38;
      spruce(x,treeHeight,base,green,snow);
    }
    dest.filter = 'blur(' + blur + 'px)';
    dest.drawImage(layer,0,0);
  }
  const tex = new THREE.CanvasTexture(scene);
  tex.wrapS = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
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

  // Smaller ice grains stay soft on the far side of focus. Near-camera
  // drift goes completely out of focus, conserving energy as the disc grows.
  float coc = abs(1.0 - uFocusDist / dist);
  vBlur = clamp(coc * (0.72 + 0.42*aSeed), 0., 1.);
  float base = aSize / dist;
  float diameter = uPixelHeight * (1.3*base + vBlur * (0.003 + 0.014*aSeed*aSeed));
  gl_PointSize = clamp(diameter, 1.8, 87.0);
  float nearFade = smoothstep(0.065, 0.18, dist);
  float farFade = 1. - smoothstep(3.1, 6.8, dist);
  vAlpha = (0.92 - 0.23*vBlur) * nearFade * farFade * mix(0.70,1.,aSeed);
  vSunTint = smoothstep(-0.4, 0.9, normalize(position).x * 0.65 - normalize(position).z * 0.55);
  gl_Position = projectionMatrix * mvPos;
}
`;

const SNOW_FRAGMENT = /* glsl */ `

varying float vBlur;
varying float vAlpha;
varying float vSunTint;
varying float vSeed;

void main() {
  vec2 uv = gl_PointCoord * 2.0 - 1.0;
  float r = length(uv);
  if (r > 1.0) discard;

  // An irregular soft tuft in focus, a soft disc away from focus.
  float rough = sin(uv.x*8. + vSeed*34.) * sin(uv.y*7. - vSeed*11.);
  float radius = r + rough*0.15*(1.-vBlur);
  float shape = 1. - smoothstep(mix(0.44,0.02,vBlur),1.,radius);
  vec3 col = mix(vec3(2.7,3.5,4.3),vec3(6.9,5.8,3.81),vSunTint);
  float a = shape * vAlpha;
  if (a < 0.01) discard;

  gl_FragColor = vec4(col, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

// Reuse a tile of soft, fractal noise across all the breath particles.
// Many of them overlap in front of the camera at the end of an exhale.
function makeMistTexture() {
  const size = 256;
  const random = makeSeededRng(321);
  const pixels = new Float32Array(size * size);
  const { lerp, smoothstep } = THREE.MathUtils;
  for (let n = 8; n <= 64; n *= 2) {
    const points = Float32Array.from({ length: n*n }, random);
    const at = (x,y) => points[(y % n)*n + x % n];
    for (let j = 0; j < size; j++) {
      const y = j*n/size;
      const v = Math.floor(y);
      const fy = smoothstep(y-v, 0, 1);
      for (let i = 0; i < size; i++) {
        const x = i*n/size;
        const u = Math.floor(x);
        const fx = smoothstep(x-u, 0, 1);
        const a = lerp(at(u,v), at(u+1,v), fx);
        const b = lerp(at(u,v+1), at(u+1,v+1), fx);
        pixels[j*size+i] += lerp(a,b,fy) * 4/n;
      }
    }
  }
  const tex = new THREE.DataTexture(Uint8Array.from(pixels, v => 255*v), size, size, THREE.RedFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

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

uniform sampler2D uMist;

void main() {
  vec2 c = vUv * 2.0 - 1.0;
  float r = length(c);
  if (r > 1.0) discard;

  // Billowing curled translucent wisps (delicate winter breath, never flat grey discs!)
  vec2 drift = vec2(uSeed * 3.7, -uAge * 0.85);
  float n1 = texture2D(uMist, (vUv * 3.6 + drift) / 8.).r;
  float n2 = texture2D(uMist, (vUv * 7.0 - drift * 1.5 + vec2(n1 * 0.95)) / 8.).r;
  float radial = pow(1.0 - r*r, 1.9);
  float wisps = smoothstep(0.42, 0.65, n2 * 0.58 + n1 * 0.55);
  float density = radial * (0.04 + 1.18 * wisps);

  // Soft near-lens fade so steam at 15 cm never shows a hard near-plane clip
  float lensFade = smoothstep(0.055, 0.125, vCamDist);
  float alpha = density * uOpacity * lensFade;
  if (alpha < 0.004) discard;

  // Warm sunlit forward-scattering glow on curling steam edges + crisp icy blue-white core
  float edgeGlow = smoothstep(0.12, 0.80, r) * (0.48 + 0.52 * n1);
  vec3 coolVapor = mix(vec3(0.76, 0.86, 0.96), uFillColor * 1.15, 0.42);
  vec3 sunlitVapor = mix(vec3(1.0, 0.91, 0.72), uSunColor * 1.55, 0.72);
  vec3 col = 1.42 * mix(coolVapor, sunlitVapor, clamp(uBacklight * (0.56 + 0.52 * edgeGlow), 0.0, 1.0));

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
  const trees = makeSpruces();
  disposables.push(trees);
  const skyGeo = new THREE.SphereGeometry(48, 32, 20);
  const skyMat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERTEX,
    fragmentShader: SKY_FRAGMENT,
    uniforms: {
      uSunDir: sharedUniforms.uSunDir,
      uTrees: { value: trees },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.renderOrder = 1;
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
  // The soles in the game rig land at y=0. Let the loose snow take the
  // first few millimetres. Darken the snow under each paw even in shade.
  snowGround.position.y = 0.004;
  const prints = Array.from({ length: 4 }, () => new THREE.Vector3(0, 5, 0));
  snowGroundMat.onBeforeCompile = shader => {
    shader.uniforms.paws = { value: prints };
    shader.vertexShader = 'varying vec2 vSnow;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n vSnow = (modelMatrix * vec4(position,1.)).xz;');
    shader.fragmentShader = 'uniform vec3 paws[4]; varying vec2 vSnow;\n' + shader.fragmentShader.replace(
      '#include <color_fragment>', `#include <color_fragment>
      for (int i = 0; i < 4; ++i) {
        vec2 p = (paws[i].xz - vSnow) * vec2(7.2, 5.8);
        float lift = smoothstep(0.065, 0.19, paws[i].y);
        diffuseColor.rgb *= 1.0 - (0.82 - 0.82 * lift) * exp(-dot(p, p));
      }`);
  };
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
  river.position.set(0, 0.006, -13.5);
  envGroup.add(river);
  disposables.push(riverGeo, riverMat);


  // Bake the snowy clearing into a single cubemap
  //    for the cornea, whiskers and snow.
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const cubeRT = new THREE.WebGLCubeRenderTarget(256, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const cubeCam = new THREE.CubeCamera(0.1, 60, cubeRT);
  cubeCam.position.set(0, 1.05, 1.15);
  cubeCam.update(renderer, scene);
  const envPMREM = pmrem.fromCubemap(cubeRT.texture);
  scene.environment = envPMREM.texture;
  disposables.push(cubeRT);
  pmrem.dispose();
  disposables.push(envPMREM);

  return buildColdAir(scene, sharedUniforms, cubeRT.texture, envGroup, disposables, prints);
}

export function buildColdAir(scene, sharedUniforms, reflection, envGroup = new THREE.Group(),
    disposables = [], prints = []) {
  if (!envGroup.parent) scene.add(envGroup);
  const rng = makeSeededRng(7719);
  // Falling snow with focus-dependent blur.
  const snowCount = 1450;
  const snowPos = new Float32Array(snowCount * 3);
  const snowSizes = new Float32Array(snowCount);
  const snowSeeds = new Float32Array(snowCount);
  const snowSpeeds = new Float32Array(snowCount);
  const snowDrift = new Float32Array(snowCount);
  const origin = new Float32Array(snowCount * 3);
  for (let i = 0; i < snowCount; i++) {
    const range = i < 48 ? 0.59 : i < 300 ? 2.2 : 6.2;
    origin[3*i] = (rng() - 0.5) * range * 1.9;
    origin[3*i+1] = rng() * (range+0.86);
    origin[3*i+2] = 1.52 - rng()*range;
    snowSizes[i] = 0.0021 + rng()**2 * 0.0072;
    snowSeeds[i] = rng();
    snowSpeeds[i] = 0.19 + rng() * 0.34;
    snowDrift[i] = rng()*Math.PI*2;
  }

  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  snowGeo.setAttribute('aSize', new THREE.BufferAttribute(snowSizes, 1));
  snowGeo.setAttribute('aSeed', new THREE.BufferAttribute(snowSeeds, 1));

  const snowUniforms = {
    uFocusDist: { value: 0.32 },
    uPixelHeight: { value: 1080 },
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
  const mist = makeMistTexture();
  disposables.push(steamGeo, mist);
  const steamPool = [];
  const STEAM_COUNT = 48;
  for (let i = 0; i < STEAM_COUNT; i += 1) {
    const mat = new THREE.ShaderMaterial({
      vertexShader: STEAM_VERTEX,
      fragmentShader: STEAM_FRAGMENT,
      uniforms: {
        uMist: { value: mist },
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
      side: THREE.FrontSide,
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
      p.life = 0.75 + steamRand() * 0.29;
      p.baseScale = (0.072 + steamRand() * 0.022) * (0.88 + 0.25 * intensity);
      p.peakOpacity = (0.158 + steamRand() * 0.09) * intensity;
      p.rotZ = steamRand() * Math.PI * 2;
      p.rotSpeed = (steamRand() - 0.5) * 0.75;
      p.mesh.position.copy(origin);
      p.vel.copy(dir).multiplyScalar(0.39 + steamRand() * 0.062);
      p.vel.x += (steamRand() - 0.5) * 0.04;
      p.vel.y += (steamRand() - 0.5) * 0.025;
      p.vel.z += (steamRand() - 0.5) * 0.03;
      p.mesh.scale.setScalar(p.baseScale * 0.36);
      p.mesh.visible = true;
      p.fall = false;
      return;
    }
  }

  // Powder kicked up by a landing paw: low, outward, settles back down.
  function emitSnowPuff(origin, intensity = 1.0) {
    let n = 3;
    for (const p of steamPool) {
      if (p.active) continue;
      const a = steamRand() * Math.PI * 2;
      p.active = true;
      p.fall = true;
      p.age = 0;
      p.life = 0.5 + steamRand() * 0.25;
      p.baseScale = (0.05 + steamRand() * 0.02) * intensity;
      p.peakOpacity = (0.22 + steamRand() * 0.08) * intensity;
      p.rotZ = steamRand() * Math.PI * 2;
      p.rotSpeed = (steamRand() - 0.5) * 0.6;
      p.mesh.position.copy(origin);
      p.mesh.position.y += 0.02;
      p.vel.set(Math.cos(a) * 0.32, 0.22 + steamRand() * 0.1, Math.sin(a) * 0.32);
      p.mesh.scale.setScalar(p.baseScale * 0.36);
      p.mesh.visible = true;
      if (--n === 0) return;
    }
  }

  function updateEnvironment(dt, time, camera, focusDist, pixelHeight) {
    snowUniforms.uFocusDist.value = focusDist;
    snowUniforms.uPixelHeight.value = pixelHeight;

    // Absolute time makes a reset or a stepped capture deterministic.
    const posAttr = snowGeo.attributes.position;
    for (let i = 0; i < snowCount; i++) {
      const height = i < 48 ? 1.45 : i < 300 ? 3.06 : 7.06;
      const fallen = time * snowSpeeds[i] % height;
      const y = (origin[3*i+1] - fallen + height) % height;
      const x = origin[3*i] + Math.sin(time * 1.41 + snowDrift[i]) * 0.09 + (height-y)*0.062;
      const z = origin[3*i+2] + Math.cos(time * 0.86 + snowDrift[i]*1.35)*0.055;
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
      p.vel.multiplyScalar(Math.exp((p.fall ? -3.2 : -1.55) * dt));
      p.vel.y += (p.fall ? -0.9 : 0.12) * dt;
      p.vel.x += 0.14 * dt;
      p.mesh.position.addScaledVector(p.vel, dt);

      const scale = p.baseScale * (0.125 + Math.pow(u, 0.88) * 2.56);
      p.mesh.scale.setScalar(scale);
      p.mesh.quaternion.copy(camQuat);
      p.rotZ += p.rotSpeed * dt;
      p.mesh.rotateZ(p.rotZ);

      const fadeIn = Math.min(1, u * 11.0);
      const fadeOut = Math.pow(1 - u, 1.65);
      p.mat.uniforms.uOpacity.value = fadeIn * fadeOut * p.peakOpacity;
      p.mesh.visible = p.mat.uniforms.uOpacity.value > 0.004;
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
    envTexture: scene.environment,
    reflection,
    emitNostrilPuff,
    emitSnowPuff,
    pawContacts: prints,
    resetSteam,
    update: updateEnvironment,
    dispose,
  };
}
