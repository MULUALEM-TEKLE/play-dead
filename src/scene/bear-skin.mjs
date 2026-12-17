import * as THREE from 'three';

// A repeating volume follows the rest surface right round the nostrils, even
// as the snout moves. Store a smooth slope and height, so the fragment shader
// can sample two scales without finite differences across cells.
export function noseTexture() {
  const size = 80;
  const cells = 10;
  const data = new Uint8Array(size ** 3 * 4);
  const height = new Float32Array(size ** 3);
  let seed = 2173;
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const points = Array.from({ length: cells ** 3 }, () => [rand(), rand(), rand()]);
  const idx = (x, y, z, n) => (x+n)%n + n * ((y+n)%n + n * ((z+n)%n));
  let i = 0;
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const u = x * cells / size, v = y * cells / size, w = z * cells / size;
        let a = 5, b = 5;
        for (let k = Math.floor(w)-1; k <= w+1; k++) {
          for (let j = Math.floor(v)-1; j <= v+1; j++) {
            for (let l = Math.floor(u)-1; l <= u+1; l++) {
              const p = points[idx(l,j,k,cells)];
              const d = (u-l-p[0])**2 + (v-j-p[1])**2 + (w-k-p[2])**2;
              b = Math.min(b, Math.max(a, d));
              a = Math.min(a, d);
            }
          }
        }
        height[i++] = Math.exp(-1.9*a) * (0.55 + 0.45 * THREE.MathUtils.smoothstep(b-a, 0, 0.27));
      }
    }
  }
  i = 0;
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const slope = (dx,dy,dz) => height[idx(x+dx,y+dy,z+dz,size)] - height[idx(x-dx,y-dy,z-dz,size)];
        data[4*i] = 128 + 127*slope(1,0,0);
        data[4*i+1] = 128 + 127*slope(0,1,0);
        data[4*i+2] = 128 + 127*slope(0,0,1);
        data[4*i+3] = 255 * height[i++];
      }
    }
  }
  const tex = new THREE.Data3DTexture(data, size, size, size);
  tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// The two atlas islands meet across the throat. Blend to a shared
// undercoat in rest space so the color boundary cannot move with the jaw.
export const NECK = /* glsl */ `
  vec3 neckCoat(vec3 p, vec3 pigment) {
    float z = p.z + 0.014*sin(p.x*52. + p.y*31.);
    float collar = smoothstep(.065,.265,z)*(1.-smoothstep(.35,.52,z))
                 * smoothstep(.42,.55,p.y);
    // Compress the dark throat and pale cheek values without
    // flattening the texture inside a lock.
    float strand = pow(max(.01,dot(pigment,vec3(6.,12.,2.))),.31);
    float warmth = smoothstep(.09,.49,z);
    vec3 base = mix(vec3(.061,.028,.011),vec3(.121,.059,.025),warmth);
    return mix(pigment, base*strand, .81*collar);
  }
`;

const SKIN = /* glsl */ `
  ${NECK}
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uFillDir;
  uniform vec3 uFillColor;
  varying vec3 vBind;
  varying vec4 vZone;
  #if defined(BEAR_FACE) || defined(BEAR_PAWS)
    uniform highp sampler3D uPores;
  #endif
  #ifdef BEAR_PAWS
    uniform float uSnowSkin;
  #endif
  #ifdef BEAR_FACE
    uniform mat3 uSkull;
  #endif

  vec3 skinLight(vec3 albedo, vec3 n, vec3 viewDir) {
    #ifdef BROWN_COAT
      albedo = neckCoat(vBind, albedo);
    #endif
    #ifdef BEAR_PAWS
      // Close-up detail on the paws and pads: cracked leather and short hair
      // grain at two scales, so the swipe holds up at the lens.
      float paw = 1. - smoothstep(0.07, 0.17, vBind.y);
      if (paw > 0.001) {
        vec4 field = textureLod(uPores, vBind / 0.018, 0.);
        vec4 fine = textureLod(uPores, vBind / 0.005, 0.);
        // Packed powder in walk-off: smooth, large patches (5 cm noise), full at
        // the sole and thinning up the leg; it hides the fine grain beneath.
        float soft = textureLod(uPores, vBind / 0.05, 0.).a;
        float cover = 1. - smoothstep(0.02, 0.13, vBind.y);
        float pack = uSnowSkin * smoothstep(0.35 * soft, 0.35 * soft + 0.3, cover);
        vec3 grad = (field.rgb - 0.5) + 0.6 * (fine.rgb - 0.5);
        n = normalize(n - grad * 0.9 * paw * (1. - 0.8 * pack));
        albedo *= mix(1., 0.62 + 0.42 * field.a + 0.26 * fine.a, paw * (1. - pack));
        albedo = mix(albedo, vec3(0.80, 0.83, 0.88), pack);
      }
    #endif
    float sun = smoothstep(-0.26, 0.95, dot(n,uSunDir));
    float fill = smoothstep(-0.9, 0.85, dot(n,uFillDir));
    vec3 ambient = mix(vec3(0.45,0.41,0.40), vec3(0.64,0.74,0.91), n.y*0.5+0.5);
    vec3 bounced = ambient + uFillColor * (0.21 + 0.47 * fill);
    vec3 light = bounced + uSunColor * (0.52 * sun);
    vec3 col = albedo * light * mix(1.0, 0.65, vZone.w);

    #if defined(BEAR_FACE) || defined(BEAR_LIDS)
      // Use a continuous soft falloff across the shared lid/coat boundary.
      vec3 eye = vec3(abs(vBind.x - 0.013) - 0.063, vBind.y - 0.818, vBind.z - 0.538);
      float rim = 1.0 - smoothstep(0.011, 0.042, length(eye * vec3(1.,1.18,0.51)));
      col = mix(col, albedo * vec3(0.50, 0.44, 0.39) * (0.92 + 0.26*fill + 0.22*sun), rim);
    #endif

    #ifdef BEAR_LIDS
      // A thin damp edge in the crease. The dry outer lid stays matte.
      float wet = (1. - smoothstep(0.002,0.008,albedo.g)) * rim;
      float gleam = pow(max(0.,dot(n, normalize(viewDir + vec3(-0.2,0.71,0.6)))), 12.);
      col += vec3(0.012,0.014,0.017) * wet * gleam;
    #endif
    #ifdef BEAR_FACE
      float nose = smoothstep(0.628, 0.649, vBind.z) * smoothstep(0.682, 0.692, vBind.y);
      nose *= 1. - smoothstep(0.045, 0.052, abs(vBind.x - 0.0145));
      if (nose > 0.001) {
        vec4 field = textureLod(uPores, vBind / 0.014, 0.);
        vec4 detail = textureLod(uPores, vBind / 0.0065, 0.);
        vec3 grad = uSkull * (field.rgb - 0.5 + 0.36 * (detail.rgb - 0.5));
        vec3 bump = normalize(n - grad * 0.67);
        float grain = 0.72 + 0.52 * field.a + 0.11 * detail.a;
        vec3 sky = normalize(vec3(-0.26,0.65,0.77) + viewDir);
        float sheen = pow(max(0., dot(bump, sky)), 9.);
        vec3 leather = vec3(0.010,0.009,0.009) * grain;
        leather += vec3(0.073,0.081,0.098) * sheen * grain;
        leather += vec3(0.006,0.008,0.011)*max(0.,dot(bump,uFillDir));
        leather += vec3(0.031,0.035,0.037) * pow(max(0., dot(bump,sky)),38.) * field.a;
        // Inside the two nasal cavities the sky and sun are occluded.
        vec2 delta = vec2(abs(vBind.x - 0.0145) - 0.0177, vBind.y - 0.721);
        float cavity = (1. - smoothstep(0.0063,0.0135,length(delta*vec2(0.94,1.04)))) *
                        (1. - smoothstep(0.662,0.6685,vBind.z));
        float recessed = 1. - smoothstep(0.661,0.674,vBind.z);
        leather *= 1.0 - 0.937 * cavity;
        leather *= 1.0 - 0.41 * recessed * (1.-smoothstep(0.012,0.019,length(delta)));
        col = mix(col, leather, nose);
      }
      // Match the rig's curved mouth cut in bind space. Cover the pale
      // painted lip, retaining the short hairs above the dark contact seam.
      float yLip = 0.6717 + 0.011 * (1. - smoothstep(0.543,0.60,vBind.z))
                    + 0.0018 * smoothstep(0.61,0.635,vBind.z);
      float lip = abs(vBind.y - yLip);
      float muzzle = smoothstep(0.52,0.564,vBind.z);
      vec3 edge = mix(vec3(0.002,0.0013,0.0012), vec3(0.019,0.014,0.012),
                      smoothstep(0.0,0.0024,lip));
      float leatherBand = muzzle * (1. - smoothstep(0.0021, 0.008, lip));
      // Desaturate the old red mouth paint, preserving the relief of the crease.
      float crease = texture(uPores,vBind*76.).a;
      vec3 chin = vec3(0.033,0.022,0.016) * (0.63+0.55*fill+sun) * (0.74 + 0.49*crease);
      float paint = (1. - smoothstep(0.005,0.015,lip)) * muzzle;
      col = mix(col, chin, paint * (1.-smoothstep(0.024,0.15,albedo.g)) * 0.78);
      float lowerLip = muzzle * (1.0 - smoothstep(0.005, 0.012, lip)) * step(vBind.y, yLip);
      col = mix(col, min(chin*1.1, col)*0.65 + chin*0.35, lowerLip);
      col = mix(col, edge * (0.84 + 0.32*crease), leatherBand);
    #endif
    return col;
  }
`;

export function enhanceBearBaseMaterial(mesh, analysis, uniforms, options = {}) {
  const mat = mesh.material;
  const lid = Boolean(options.lid);
  const face = Boolean(options.face);
  if (analysis) {
    mesh.geometry.setAttribute('aSurfaceZone', new THREE.BufferAttribute(analysis.surfaceZoneArr, 4));
    mesh.geometry.setAttribute('aRestPos', new THREE.BufferAttribute(analysis.restPosArr, 3));
  }
  mat.vertexColors = lid; // coat alpha holds length, lid RGB holds crease occlusion
  mat.transparent = false;
  mat.alphaTest = 0;
  mat.roughness = 0.92;
  mat.normalScale?.setScalar(lid ? 0.30 : 0.48);
  if (lid) mat.defines.BEAR_LIDS = 1;
  if (face) mat.defines.BEAR_FACE = 1;
  if (!lid) mat.defines.BEAR_PAWS = 1;
  if (analysis?.hasAuthoredMask) mat.defines.BROWN_COAT = 1;
  mat.onBeforeCompile = (shader) => {
    for (const key of ['uSunDir','uSunColor','uFillDir','uFillColor','uPores','uSkull','uSnowSkin']) {
      shader.uniforms[key] = uniforms[key];
    }
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      varying vec4 vZone;
      varying vec3 vBind;
      #ifndef BEAR_LIDS
        attribute vec4 aSurfaceZone;
        attribute vec3 aRestPos;
      #endif
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      #ifdef BEAR_LIDS
        vZone = vec4(0.);
        vBind = position;
      #else
        vZone = aSurfaceZone;
        vBind = aRestPos;
      #endif
    `);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + SKIN)
      .replace('#include <opaque_fragment>', `
        mat3 world = transpose(mat3(viewMatrix));
        outgoingLight = skinLight(diffuseColor.rgb, normalize(world * normal), normalize(world * vViewPosition));
        #include <opaque_fragment>
      `);
  };
  mat.needsUpdate = true;
}
