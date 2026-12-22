/**
 * One camera for the flight and the player's eye: contact occlusion, a real
 * aperture, lens bloom and a film response over the linear HDR picture.
 * develop() is the only place that tone maps.
 */
import * as THREE from 'three';

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;

const DEPTH = /* glsl */ `
  #include <packing>
  varying vec2 vUv;
  uniform sampler2D uColor, uDepth, uHalf, uSoft, uBloom, uShade;
  uniform vec2 uPixel, uRange, uView;
  uniform float uFocus, uLens, uTick;
  float zAt(vec2 uv) { return -perspectiveDepthToViewZ(texture2D(uDepth, uv).r, uRange.x, uRange.y); }
  // Radius of the circle of confusion, in pixels of the full picture.
  float cocAt(float z) {
    // The eye gives the near side less blur than a lens. The jacket stays legible.
    return min(uLens * (z < uFocus ? 0.5 : 1.) * abs(z - uFocus) / (z * max(uFocus, 0.1)), 17.);
  }
  float dither(vec2 p) { return fract(52.982 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
`;

// Half size. Each pair of opposite samples cancels the slope of the surface,
// so only creases and contacts darken: chin over neck, foot on snow.
const SHADE = DEPTH + /* glsl */ `
  void main() {
    float z = zAt(vUv);
    if (z > 9.) { gl_FragColor = vec4(1.); return; }
    float turn = 6.2832 * dither(gl_FragCoord.xy);
    vec2 v = vec2(cos(turn), sin(turn));
    float sum = 0., total = 0.;
    float jitter = 0.6 + 0.8 * fract(turn * 7.31);
    for (int i = 0; i < 12; i++) {
      float span = (0.012 + 0.0125 * float(i)) * jitter * mix(1., 2.2, smoothstep(0.8, 3., z));
      vec2 r = v * span / (z * uView) * 0.5;
      vec2 dz = z - vec2(zAt(vUv + r), zAt(vUv - r));
      float keep = 1. - smoothstep(0.12, 0.42, max(abs(dz.x), abs(dz.y)));
      vec2 rise = dz * inversesqrt(span * span + dz * dz);
      sum += max(rise.x + rise.y - 0.10, 0.) * keep;
      total += 1.;
      v = mat2(0.362, 0.932, -0.932, 0.362) * v;
    }
    gl_FragColor = vec4(1. - min(0.80, 1.25 * sum / total));
  }
`;

const HALF = DEPTH + /* glsl */ `
  void main() {
    vec3 c = vec3(0.);
    float w = 0.;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(i & 1, i >> 1) - 0.5;
      vec3 s = min(texture2D(uColor, vUv + o * uPixel).rgb, 24.);
      // Weigh down single hot pixels. They would sparkle in the bokeh.
      float k = 1. / (1. + 0.12 * max(s.r, max(s.g, s.b)));
      c += s * k; w += k;
    }
    float z = zAt(vUv);
    gl_FragColor = vec4(c / w, cocAt(z) * (z < uFocus ? -1. : 1.));
  }
`;

const SOFT = DEPTH + /* glsl */ `
  void main() {
    vec4 mid = texture2D(uHalf, vUv);
    float own = abs(mid.a);
    vec3 c = mid.rgb;
    float total = 1., spread = own;
    float a = 6.2832 * dither(gl_FragCoord.xy);
    // Most of a face is sharp. Leave when no neighbour can blur over it.
    if (own < 0.6) {
      float reach = 0.;
      for (int i = 0; i < 8; i++) {
        float d = i < 4 ? 4. : 12.;
        reach = max(reach, abs(texture2D(uHalf, vUv + vec2(cos(a), sin(a)) * d * uPixel).a) - d * 0.4);
        a += 1.5708;
      }
      if (reach < 0.) { gl_FragColor = mid; return; }
    }
    float r = 0.9;
    for (int i = 0; i < 52; i++) {
      vec4 s = texture2D(uHalf, vUv + vec2(cos(a), sin(a)) * r * uPixel);
      float size = abs(s.a);
      if (s.a > mid.a) size = min(size, own * 2.);
      float m = smoothstep(r - 1., r + 1., size);
      c += mix(c / total, s.rgb, m);
      spread += mix(spread / total, size, m);
      total += 1.;
      a += 2.39996;
      r += 1.45 / sqrt(r) * 0.98;
      if (r > 17.) break;
    }
    gl_FragColor = vec4(c / total, spread / total);
  }
`;

const DOWN = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uFrom;
  uniform vec2 uStep;
  uniform float uKnee;
  void main() {
    vec3 c = texture2D(uFrom, vUv).rgb * 0.25;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(i & 1, i >> 1) * 2. - 1.;
      c += texture2D(uFrom, vUv + o * uStep).rgb * 0.1875;
    }
    float l = max(c.r, max(c.g, c.b));
    gl_FragColor = vec4(c * mix(1., smoothstep(0.55, 2.6, l), uKnee), 1.);
  }
`;

const UP = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uFrom;
  uniform vec2 uStep;
  void main() {
    vec3 c = texture2D(uFrom, vUv).rgb * 0.25;
    for (int i = 0; i < 4; i++) {
      vec2 o = vec2(i & 1, i >> 1) * 2. - 1.;
      c += texture2D(uFrom, vUv + o * uStep).rgb * 0.125;
      c += texture2D(uFrom, vUv + (i < 2 ? vec2(o.x, 0.) : vec2(0., o.x)) * uStep).rgb * 0.0625;
    }
    gl_FragColor = vec4(c * 0.72, 1.);
  }
`;

const DEVELOP = DEPTH + /* glsl */ `
  uniform bool uEye;
  void main() {
    vec2 q = vUv - 0.5;
    float edge = dot(q, q);
    // A trace of lateral colour error, only towards the corners.
    vec2 split = q * edge * 0.0045;
    vec3 col = texture2D(uColor, vUv).rgb;
    col.r = texture2D(uColor, vUv + split).r;
    col.b = texture2D(uColor, vUv - split).b;
    if (uEye) {
      float ao = 0.;
      // Four filtered taps on texel corners make a 4 x 4 box. It hides the dither.
      for (int i = 0; i < 4; i++) ao += texture2D(uShade, (floor(vUv / uPixel * 0.5 + 0.5) + vec2(i & 1, i >> 1) * 2. - 1.) * uPixel * 2.).r * 0.25;
      vec3 dim = mix(vec3(ao * ao * 0.7 + ao * 0.3, ao, pow(ao, 0.8)), vec3(ao), 0.35);
      vec4 soft = texture2D(uSoft, vUv);
      float blend = smoothstep(0.7, 2.6, max(soft.a, cocAt(zAt(vUv))));
      col = mix(col, soft.rgb, blend) * dim;
    }
    vec3 bloom = texture2D(uBloom, vUv).rgb;
    col += bloom * vec3(0.052, 0.044, 0.040);
    vec2 xy = q * vec2(1.16, 0.92);
    col *= 1. - 0.66 * dot(xy, xy);
    col = max(vec3(0.), col * 1.08 - vec3(0.004, 0.005, 0.006));
    gl_FragColor = vec4(col, 1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    vec3 c = gl_FragColor.rgb;
    float lum = dot(c, vec3(.21, .72, .07));
    c = mix(vec3(lum), c, 1.17);
    c = mix(c, c * c * (3. - 2. * c), 0.26);
    // Fine silver grain, strongest in the middle tones.
    float n = fract(sin(dot(gl_FragCoord.xy + uTick * vec2(17.3, 9.1), vec2(12.9898, 78.233))) * 43758.5453)
            + fract(sin(dot(gl_FragCoord.xy - uTick * vec2(5.7, 13.9), vec2(39.346, 11.135))) * 24634.6345) - 1.;
    gl_FragColor.rgb = c + n * (0.006 + 0.022 * lum * (1. - lum));
  }
`;

/**
 * Share of the full resolution that this GPU can draw at 60 fps. Feed it the
 * time of each live frame. It gives way after 45 slow frames and tries the
 * next step up after 10 calm seconds. A step that fails is not tried again.
 */
export function buildPacer(floor = 0.62, step = 0.85) {
  let mean = 16, wait = 0, top = 1, rose = false;
  const pacer = {
    scale: 1,
    frame(ms) {
      if (ms > 250) return; // loading, or a hidden window
      mean += (ms - mean) * 0.05;
      if (++wait < 45) return;
      if (mean > 17.6 && pacer.scale > floor) {
        if (rose && wait < 300) top = pacer.scale * step;
        pacer.scale = Math.max(floor, pacer.scale * step);
        rose = false;
        wait = 0;
      } else if (mean < 17 && wait > 600 && pacer.scale < top - 0.01) {
        pacer.scale = Math.min(top, pacer.scale / step);
        rose = true;
        wait = 0;
      }
    },
  };
  return pacer;
}

export function buildCameraFilm(renderer, camera) {
  const type = THREE.HalfFloatType;
  const plain = () => new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
  const hdr = new THREE.WebGLRenderTarget(1, 1, {
    type, samples: 4, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
  });
  const flight = plain(), half = plain(), soft = plain(), shade = plain();
  const chain = Array.from({ length: 6 }, plain);
  const uniforms = {
    uColor: { value: null }, uDepth: { value: hdr.depthTexture }, uHalf: { value: half.texture },
    uSoft: { value: soft.texture }, uShade: { value: shade.texture }, uBloom: { value: chain[0].texture },
    uPixel: { value: new THREE.Vector2() }, uRange: { value: new THREE.Vector2() }, uView: { value: new THREE.Vector2() },
    uFocus: { value: 2 }, uLens: { value: 4.2 }, uTick: { value: 0 }, uEye: { value: false },
    uFrom: { value: null }, uStep: { value: new THREE.Vector2() }, uKnee: { value: 0 },
  };
  const pass = (fragmentShader, extra) => new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, ...extra,
  });
  const make = {
    shade: pass(SHADE), half: pass(HALF), soft: pass(SOFT), down: pass(DOWN),
    up: pass(UP, { blending: THREE.AdditiveBlending, transparent: true }), develop: pass(DEVELOP),
  };
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), make.half);
  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  screen.frustumCulled = false;
  const size = new THREE.Vector2(), last = new THREE.Vector3();
  const pacer = buildPacer();
  let looking = false;
  function run(material, target) {
    screen.material = material;
    renderer.setRenderTarget(target);
    renderer.render(screen, ortho);
  }
  return {
    target: hdr, flight,
    fit() {
      renderer.getDrawingBufferSize(size);
      const { scale } = pacer;
      if (size.x === last.x && size.y === last.y && scale === last.z) return;
      last.set(size.x, size.y, scale);
      flight.setSize(size.x, size.y);
      const w = Math.round(size.x * scale), h = Math.round(size.y * scale);
      hdr.setSize(w, h);
      for (const t of [half, soft, shade]) t.setSize(Math.ceil(w / 2), Math.ceil(h / 2));
      chain.forEach((t, i) => t.setSize(Math.ceil(w / 2 ** (i + 1)), Math.ceil(h / 2 ** (i + 1))));
    },
    /** Call once for each live frame. Captures do not call it and keep the full size. */
    pace(ms) { if (looking) pacer.frame(ms); },
    get scale() { return pacer.scale; },
    /** Tone map the eye view (with its focus distance) or the finished flight picture. */
    develop(time, focus = 0) {
      const eye = focus > 0, auto = renderer.autoClear;
      renderer.autoClear = false;
      uniforms.uEye.value = eye;
      looking = eye;
      const source = eye ? hdr : flight;
      uniforms.uColor.value = source.texture;
      uniforms.uPixel.value.set(1 / source.width, 1 / source.height);
      uniforms.uLens.value = 4.2 * source.height / 1080;
      uniforms.uRange.value.set(camera.near, camera.far);
      uniforms.uView.value.set(1 / camera.projectionMatrix.elements[0], 1 / camera.projectionMatrix.elements[5]);
      uniforms.uFocus.value = focus;
      uniforms.uTick.value = Math.floor(time * 24) % 97;
      if (eye) {
        run(make.shade, shade);
        run(make.half, half);
        run(make.soft, soft);
      }
      let from = eye ? half.texture : flight.texture, w = eye ? half.width : size.x, h = eye ? half.height : size.y;
      chain.forEach((to, i) => {
        uniforms.uFrom.value = from;
        uniforms.uStep.value.set(1 / w, 1 / h);
        uniforms.uKnee.value = i ? 0 : 1;
        run(make.down, to);
        ({ texture: from, width: w, height: h } = to);
      });
      for (let i = chain.length - 1; i > 0; i--) {
        uniforms.uFrom.value = chain[i].texture;
        uniforms.uStep.value.set(1 / chain[i].width, 1 / chain[i].height);
        run(make.up, chain[i - 1]);
      }
      run(make.develop, null);
      renderer.autoClear = auto;
    },
    dispose() {
      for (const d of [hdr, hdr.depthTexture, flight, half, soft, shade, ...chain, ...Object.values(make), screen.geometry]) d.dispose();
    },
  };
}
