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
    float z = p.z + 0.02*sin(p.x*52. + p.y*31.) + 0.011*sin(p.x*80. - p.y*118.);
    float collar = smoothstep(-.065,.14,z)*(1.-smoothstep(.31,.50,z))
                 * smoothstep(.42,.55,p.y);
    // Compress the dark throat and pale cheek values without
    // flattening the texture inside a lock.
    float strand = pow(max(.01,dot(pigment,vec3(6.,12.,2.))),.22);
    float warmth = smoothstep(.15,.48,z);
    vec3 base = mix(vec3(.061,.028,.011),vec3(.121,.059,.025),warmth);
    return mix(pigment, base*strand, .97*collar);
  }
`;

// Shared by the hair and the skin under it. The low sun reaches a lock only
// where the bear does not shade itself. Snow light fills from below.
export const COAT = /* glsl */ `
  uniform sampler2D uSunMap;
  uniform mat4 uSunMatrix;
  float sunTap(vec3 q) {
    return step(q.z - 0.0012, dot(textureLod(uSunMap, q.xy, 0.), vec4(1., 1./256., 1./65536., 1./16777216.) * (255./256.)));
  }
  // One tap for a hair: the caller scatters the hairs of a lock.
  float sunAt(vec3 world) { return sunTap((uSunMatrix * vec4(world, 1.)).xyz); }
  float sunReach(vec3 world) {
    vec3 q = (uSunMatrix * vec4(world, 1.)).xyz;
    float lit = 0.;
    for (int i = 0; i < 4; i++) lit += sunTap(q + vec3((vec2(i & 1, i >> 1) - 0.5) * 0.0062, 0.)) * 0.25;
    return lit;
  }
  vec3 coatLight(vec3 n, vec3 fillDir, vec3 fillColor) {
    vec3 sky = mix(vec3(0.38, 0.41, 0.48), vec3(0.56, 0.66, 0.85), smoothstep(-0.7, 0.9, n.y));
    return sky + fillColor * (0.05 + 0.34 * smoothstep(-0.7, 0.95, dot(n, fillDir)));
  }
  // The atlas paints one even orange. A grizzly is a dark brown animal with
  // a paler saddle and face, darker legs and ears, and sun-bleached tips.
  vec3 coatPigment(vec3 c, vec3 p, float tip) {
    float lum = dot(c, vec3(0.3, 0.6, 0.1));
    float patches = sin(p.x * 13. + 2. * sin(p.y * 7.)) * sin(p.y * 11. - p.z * 6. + 1.3) * 0.5
                  + sin(p.z * 23. + p.x * 17. + 2.1) * sin(p.y * 29. - p.x * 9.) * 0.3;
    float legs = 1. - smoothstep(0.12, 0.52, p.y);
    // The snout is short tan hair, close to the forehead in tone and not white.
    float pale = smoothstep(0.10, 0.34, lum);
    c = mix(c, lum * vec3(1.28, 0.93, 0.66), pale) / (1. + 1.9 * max(0., lum - 0.09));
    lum = dot(c, vec3(0.3, 0.6, 0.1));
    c = mix(vec3(lum), c, 0.66) * vec3(0.80, 0.77, 0.78);
    // The body atlas is darker than the head atlas. Meet at the shoulder.
    c *= (0.80 + 0.26 * patches) * mix(1., 0.66, legs) * mix(1.6, 1., smoothstep(0.08, 0.42, p.z));
    return c * mix(0.72, 1.32, tip) + vec3(0.030, 0.024, 0.017) * tip * tip * (1. - legs);
  }
`;

const SKIN = /* glsl */ `
  ${NECK}
  ${COAT}
  varying vec3 vSunAt;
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
    uniform vec4 uSnowSkin;
  #endif
  #ifdef BEAR_FACE
    uniform mat3 uSkull;
  #endif

  #ifdef BEAR_LIDS
    uniform float uBlinkMask;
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
        // Both forepaws share the body draw. The new islands carry a
        // longitudinal horn coordinate or a local pad chart in COLOR_0.
        vec3 grad = (field.rgb - 0.5) + 0.6 * (fine.rgb - 0.5);
        vec3 sky = normalize(vec3(-.39,.84,.39));
        vec3 halfSky = normalize(viewDir + sky);
        if (vZone.g < .1) {
          float t = vZone.r;
          float rib = vZone.b + .011 * field.a + .018 * sin(t * 6. + vZone.b * 9.);
          float id = vZone.g * 64.;
          float grain = textureLod(uPores,vec3(rib*2.3, t*.27, id*.26),0.).a;
          float split = rib + .035*(grain - .5) + .07*sin(id*2.3 + t*4.);
          float bleach = smoothstep(.42,1.06,t + .095 * cos(id * 2.2));
          float edge = smoothstep(.51,.68,split) * smoothstep(.25,.69,t);
          float worn = smoothstep(.86,.99,t + .087 * (fine.a - .5));
          float streak = sin(118. * rib) * .039 + sin(51. * rib) * .068;
          vec3 horn = mix(vec3(.019,.010,.008),vec3(.235,.159,.100),bleach);
          horn += vec3(.244,.216,.164) * edge;
          horn += vec3(.061,.05,.039) * smoothstep(.74,.9,grain) * smoothstep(.35,.66,t);
          horn = mix(horn,vec3(.47,.399,.285), worn * (.43 + .5 * field.a));
          horn *= .57 + .20 * field.a + .14 * fine.a + .45 * grain + streak;
          n = normalize(n - grad * (.18 + worn * .24));
          float diffuse = .44 + .58 * max(0.,dot(n,sky)) + .29 * max(0.,dot(n,uFillDir));
          float gloss = pow(max(0.,dot(n,halfSky)),19.);
          return horn * diffuse + vec3(.14,.142,.15) * gloss * (.23 + .77 * bleach) * (1. - .7 * worn);
        }

        float padMix = 0.;
        vec3 padColor = vec3(0.);
        if (vZone.g < .90) {
          // The chart wraps down the rolled rim. The fur roots begin on
          // that slope, just outside the compressed weight-bearing crown.
          bool palm = vZone.g > .5 && vZone.g < .7;
          vec2 uv = (vZone.rb - .5) / .34;
          float r = length(uv);
          float worn = 1. - smoothstep(.25,.96,r);
          float edge = 1. - smoothstep(.74,1.04,r);
          padMix = 1. - smoothstep(.90,1.07,r + .09*(fine.a - .5));
          vec3 grain = vBind * vec3(14.,11.,24.);
          grain.z += .078 * sin(grain.x * 7.1 + 2.5 * grain.z);
          float fold = textureLod(uPores, grain, 0.).a;
          float warp = .054 * (fold - .5) + .026 * (field.a - .5);
          float arc = uv.y + .21 * uv.x * uv.x + warp;
          float mainLine = palm ? arc + .22 + .17 * sin(5.*uv.x)
                                : arc + .54 + .24 * sin(32. * vZone.g + uv.x);
          float line = 1. - smoothstep(.003,palm ? .036 : .057,abs(mainLine));
          float lip = 1. - smoothstep(.0,.055,abs(mainLine + .047));
          float ridges = r + warp + .023 * sin(11. * uv.x - 6. * uv.y);
          float ring = 1. - smoothstep(.001,.033,abs(ridges - .79));
          float wrinkle = sin(ridges * 67. + 1.8 * fold) * smoothstep(.42,.83,r);
          float broken = smoothstep(.22,.66,fold + .27 * field.a);
          float branch = abs(arc + .39 - .2 * uv.x + .061 * sin(7. * uv.x));
          float fineLine = (1. - smoothstep(.0,.026,branch)) * smoothstep(.25,.74,-uv.x);
          float crease = (.40 * line + .29 * fineLine + .31 * ring + .105 * wrinkle) * broken;
          float wear = .53 + .32 * field.a + .22 * fine.a + .39 * fold;
          wear *= (1. - crease + .21 * lip * broken) * (.34 + .66 * edge);
          vec3 leather = palm ? vec3(.059,.039,.033) : vec3(.043,.033,.032);
          leather *= .67 + .45 * worn;
          n = normalize(n - grad * .63);
          float wrap = clamp(.29 + .81 * dot(n,sky), 0., 1.);
          float diffuse = .35 + 1.03 * wrap + .22 * max(0.,dot(n,uFillDir));
          float gloss = pow(max(0.,dot(n,halfSky)),9.) * (.45 + .79 * field.a);
          padColor = (leather * diffuse + vec3(.061,.069,.081) * gloss) * wear;
          if (padMix >= 1.) return padColor;
        }
        // Only the hair and webbing collect packed powder.
        float soft = textureLod(uPores, vBind / 0.05, 0.).a;
        vec2 pair = vBind.z > -0.4 ? uSnowSkin.xy : uSnowSkin.zw;
        float cover = 1. - smoothstep(0.015, 0.119, vBind.y + .03 * soft);
        float pack = (vBind.x > 0. ? pair.x : pair.y) * cover * (.29 + .71 * soft);
        n = normalize(n - grad * 0.9 * paw * (1. - 0.8 * pack));
        float web = 1.-smoothstep(0.03,0.084,vBind.y);
        albedo = mix(albedo, vec3(.038,.019,.012), 0.79*web);
        if (vBind.z > -.15 && web > 0.) {
          // Fine undercoat in the web runs up the toes and fans around the palm.
          float lateral = abs(vBind.x) - .15;
          vec3 strand = vec3(lateral - vBind.z * lateral * 1.8, vBind.y, vBind.z);
          float nap = textureLod(uPores, strand * vec3(179.,53.,29.) + .08*grad, 0.).a;
          albedo *= mix(1., .49 + .91 * nap, web);
        }
        albedo *= mix(1., 0.62 + 0.42 * field.a + 0.26 * fine.a, paw * (1. - pack));
        albedo = mix(albedo, vec3(0.80, 0.83, 0.88), pack);
        if (padMix > 0.) return mix(albedo * .73, padColor, padMix);
      }
    #endif
    float sun = smoothstep(-0.12, 0.95, dot(n,uSunDir)) * sunReach(vSunAt);
    float fill = smoothstep(-0.9, 0.85, dot(n,uFillDir));
    albedo = coatPigment(albedo, vBind, 0.45);
    #ifdef BEAR_LIDS
      albedo = dot(albedo, vec3(0.3,0.6,0.1)) * mix(vec3(1.25,0.93,0.68), vec3(0.5,0.42,0.38), 1. - smoothstep(0.02,0.30,vZone.r));
    #endif
    // The skin of the ear is dark. Hair is thin there.
    albedo *= 1. - 0.45 * smoothstep(0.885, 0.915, vBind.y) * smoothstep(0.085, 0.10, abs(vBind.x - 0.014)) * step(0.28, vBind.z);
    vec3 light = coatLight(n, uFillDir, uFillColor) + uSunColor * (0.52 * sun);
    // The lips are nearly black.
    vec3 col = mix(albedo, vec3(dot(albedo, vec3(0.4))), 0.6 * vZone.w) * light * mix(0.92, 0.34, vZone.w);

    #if defined(BEAR_FACE) || defined(BEAR_LIDS)
      // Use a continuous soft falloff across the shared lid/coat boundary.
      vec3 eye = vec3(abs(vBind.x - 0.013) - 0.063, vBind.y - 0.818, vBind.z - 0.538);
      eye.y -= 0.12*eye.x + 0.0016*sin(eye.x*330.);
      float rim = 1.0 - smoothstep(0.010, 0.030, length(eye * vec3(1.,1.28,0.51)));
      col = mix(col, albedo * vec3(0.50, 0.45, 0.42) * (0.92 + 0.26*fill + 0.22*sun), rim);
    #endif

    #ifdef BEAR_LIDS
      // A thin damp edge in the crease. The dry outer lid stays matte.
      float wet = (1. - smoothstep(0.002,0.008,albedo.g)) * rim;
      float gleam = pow(max(0.,dot(n, normalize(viewDir + vec3(-0.2,0.71,0.6)))), 12.);
      float line = smoothstep(.01,.06,vZone.r)*(1.-smoothstep(.08,.25,vZone.r));
      col += vec3(0.072,0.081,0.091) * wet * gleam * line * uBlinkMask;
    #endif
    #ifdef BEAR_FACE
      float nose = smoothstep(0.628, 0.649, vBind.z) * smoothstep(0.682, 0.692, vBind.y);
      nose *= 1. - smoothstep(0.045, 0.052, abs(vBind.x - 0.0145));
      nose = max(nose, 1. - vZone.b);
      if (nose > 0.001) {
        // The rolled leather carries occlusion and moisture through the flare.
        float wet = (1. - vZone.b) * vZone.g;
        vec4 field = textureLod(uPores, vBind / 0.014 + 0.36 * vBind.yzx / 0.026, 0.);
        vec4 detail = textureLod(uPores, vBind / 0.0065, 0.);
        vec3 grad = uSkull * (field.rgb - 0.5 + 0.36 * (detail.rgb - 0.5));
        vec3 bump = normalize(n - grad * 0.67);
        float grain = 0.72 + 0.52 * field.a + 0.11 * detail.a;
        vec3 sky = normalize(vec3(-0.26,0.65,0.77) + viewDir);
        float sheen = pow(max(0., dot(bump, sky)), 9.);
        vec3 leather = vec3(0.0085,0.0072,0.0068) * grain;
        leather += vec3(0.017,0.020,0.025) * sheen * grain;
        leather += vec3(0.005,0.0065,0.009)*max(0.,dot(bump,uFillDir));
        // A damp film breaks into small glints on the pores.
        vec3 fine = normalize(n - grad * 1.25);
        leather += vec3(0.20,0.235,0.28) * pow(max(0., dot(fine,sky)),70.) * smoothstep(0.25,0.75,field.a);
        leather += vec3(0.055,0.065,0.08) * pow(max(0., dot(fine,normalize(viewDir + vec3(0.1,0.95,0.1)))),24.);
        vec3 snowDir = normalize(viewDir + vec3(-0.31,-0.51,0.69));
        leather += wet * vec3(0.26,0.30,0.35) * grain *
                   pow(max(0., dot(bump,snowDir)), 38.);
        leather *= vZone.r;
        col = mix(col, leather, nose);
      }
      // Match the rig's curved mouth cut in bind space. Cover the pale
      // painted lip, retaining the short hairs above the dark contact seam.
      float yLip = 0.6717 + 0.011 * (1. - smoothstep(0.543,0.60,vBind.z))
                    + 0.0018 * smoothstep(0.61,0.635,vBind.z);
      float center = abs(vBind.x - 0.0145);
      float groove = 1. - smoothstep(0.0004,0.0037,center);
      yLip += 0.0026 * groove * smoothstep(0.612,0.635,vBind.z);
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
      float cleft = smoothstep(0.618,0.633,vBind.z) * smoothstep(0.669,0.676,vBind.y)
                  * (1.-smoothstep(0.694,0.709,vBind.y));
      float width = 0.006 + 0.55 * abs(vBind.y - 0.680) + 0.004 * crease;
      float cleftHair = 1.-smoothstep(0.001,width,center);
      // Blend over stretched atlas texels under the septum with short
      // hairs fanning out on both sides of the lip.
      float bridge = smoothstep(.617,.633,vBind.z)*(1.-smoothstep(.009,.026,center));
      bridge *= smoothstep(.673,.681,vBind.y)*(1.-smoothstep(.687,.696,vBind.y));
      vec3 fibers = vec3(center - .38*vBind.y, vBind.y, vBind.z) * vec3(156.,49.,47.);
      float stubble = textureLod(uPores, fibers, 0.).a;
      vec3 shortHair = vec3(.094,.063,.042)*(.14 + 1.22*stubble + .36*crease)*(.58 + .6*fill + .45*sun);
      col = mix(col, shortHair, bridge * (1. - nose) * .95);
      col = mix(col, edge * (0.84 + 0.32*crease), leatherBand);
      col = mix(col, vec3(0.015,0.010,0.009) * (0.67+0.6*crease) * (1.-0.62*groove),
                cleft*cleftHair);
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
    for (const key of ['uSunDir','uSunColor','uFillDir','uFillColor','uPores','uSkull','uSnowSkin','uBlinkMask','uSunMap','uSunMatrix']) {
      shader.uniforms[key] = uniforms[key];
    }
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `
      #include <common>
      varying vec4 vZone;
      varying vec3 vBind;
      varying vec3 vSunAt;
      #ifndef BEAR_LIDS
        #ifdef BROWN_COAT
          attribute vec4 color;
        #endif
        attribute vec4 aSurfaceZone;
        attribute vec3 aRestPos;
      #endif
    `).replace('#include <begin_vertex>', `
      #include <begin_vertex>
      #ifdef BEAR_LIDS
        vZone = vec4(color.rgb,0.);
        vBind = position;
      #else
        vZone = vec4(1.,1.,1.,aSurfaceZone.w);
        #ifdef BROWN_COAT
          vZone.rgb = color.rgb;
        #endif
        vBind = aRestPos;
      #endif
    `).replace('#include <project_vertex>', `
      #include <project_vertex>
      vSunAt = (modelMatrix * vec4(transformed, 1.)).xyz + normalize(mat3(modelMatrix) * objectNormal) * 0.014;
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

// The modelled snout is broad, with a large nose pad and large round ears,
// like a toy. Refine them in bind space, after the surface analysis has read
// the painted zones.
export function refineHead({ attributes: { position: p } }) {
  const { smoothstep } = THREE.MathUtils;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // A bear's chin is small and sits behind the hanging upper lip.
    const chin = smoothstep(z, 0.50, 0.60) * (1 - smoothstep(y, 0.655, 0.688)) * smoothstep(y, 0.54, 0.60);
    if (chin > 0) p.setXYZ(i, x + (0.0145 - x) * 0.14 * chin, y + (0.678 - y) * 0.22 * chin, z - 0.026 * chin);
    if (z > 0.47 && y > 0.56) {
      const snout = smoothstep(z, 0.47, 0.61), pad = smoothstep(z, 0.585, 0.655);
      p.setX(i, 0.0145 + (p.getX(i) - 0.0145) * (1 - 0.10 * snout - 0.12 * pad));
      p.setY(i, 0.700 + (p.getY(i) - 0.700) * (1 - 0.05 * snout - 0.13 * pad));
    } else if (z > 0.28 && y > 0.90 && Math.abs(x - 0.014) > 0.09) {
      const ear = 0.20 * smoothstep(y, 0.90, 0.95), side = Math.sign(x);
      p.setXYZ(i, x + (0.014 + side * 0.150 - x) * ear, y + (0.905 - y) * ear, z + (0.40 - z) * ear);
    }
  }
  p.needsUpdate = true;
}
