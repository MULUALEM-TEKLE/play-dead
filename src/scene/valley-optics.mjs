/**
 * Integrate the low sun through the same static forest shadow map used on
 * the river. Quarter-size light and colour buffers keep the softness in
 * the air. The full-size resolve retains the edges of rocks and needles.
 */
import * as THREE from 'three';

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy,0.,1.);
  }
`;

const AIR = /* glsl */ `
  #include <packing>
  varying vec2 vUv;
  uniform mat4 uRayMatrix, uShadow;
  uniform vec3 uEye;
  uniform vec2 uPixel;
  uniform sampler2D uDepth, uColor, uOccluders;
  uniform vec2 uRange;

  void main() {
    vec3 ray = (uRayMatrix * vec4(vUv*2.-1.,1.,1.)).xyz;
    float d = texture2D(uDepth,vUv).x;
    float z = -perspectiveDepthToViewZ(d,uRange.x,uRange.y);
    float len = min(55.,z*length(ray));
    vec3 dir = normalize(ray);
    vec3 origin = (uShadow * vec4(uEye,1.)).xyz;
    vec3 path = mat3(uShadow) * dir * len;
    float jitter = fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
    float shafts = 0.;
    for (int i=0;i<16;i++) {
      float t = (float(i) + jitter) / 16.;
      vec3 q = origin + path*t;
      float depth = unpackRGBAToDepth(texture2D(uOccluders, q.xy));
      float hit = smoothstep(-0.0004,0.0004,depth-q.z);
      float border = max(abs(q.x-0.5),abs(q.y-0.5));
      hit *= 1.-smoothstep(0.41,0.49,border);
      float h = max(0.,uEye.y + dir.y*t*len);
      shafts += hit * (0.16 + exp(-h*0.14)) * (1.-0.61*t);
    }
    vec2 b = uPixel * 0.91;
    vec3 col = texture2D(uColor,vUv+b).rgb + texture2D(uColor,vUv-b).rgb
             + texture2D(uColor,vUv+vec2(b.x,-b.y)).rgb + texture2D(uColor,vUv+vec2(-b.x,b.y)).rgb;
    gl_FragColor = vec4(col*0.25, shafts*len/(16.*32.));
  }
`;

const RESOLVE = /* glsl */ `
  #include <packing>
  varying vec2 vUv;
  uniform sampler2D uColor, uAir, uDepth;
  uniform vec2 uPixel, uRange;
  uniform vec3 uSunDir;
  uniform mat4 uRayMatrix;
  uniform bool uLying, uFilm;

  // Opposite depth samples cancel the slope of an open snowbank. Where
  // both horizons rise, reduce skylight inside the crease or under a lip.
  float cavity(float z, float jitter) {
    vec2 v = vec2(cos(jitter*6.283),sin(jitter*6.283));
    vec2 scale = 0.5 / (z * vec2(length(uRayMatrix[0].xyz),length(uRayMatrix[1].xyz)));
    float sum = 0.;
    for (int i=0;i<5;i++) {
      float span = 0.025 + float(i*i)*0.016;
      vec2 r = v * span * scale;
      vec2 dz = z + vec2(perspectiveDepthToViewZ(texture2D(uDepth,vUv+r).r,uRange.x,uRange.y),
                         perspectiveDepthToViewZ(texture2D(uDepth,vUv-r).r,uRange.x,uRange.y));
      // Reject a whole pair at a depth discontinuity. Rejecting just the
      // distant sample darkens flat slopes along a silhouette.
      float weight = 1. - smoothstep(0.35,1.25,max(abs(dz.x),abs(dz.y)));
      vec2 horizon = dz * inversesqrt(span*span + dz*dz);
      sum += max(horizon.x+horizon.y-0.09,0.) * weight;
      v = mat2(0.362,0.932,-0.932,0.362) * v;
    }
    return min(0.61,sum*0.164);
  }

  void main() {
    vec3 ray = (uRayMatrix * vec4(vUv*2.-1.,1.,1.)).xyz;
    float z = -perspectiveDepthToViewZ(texture2D(uDepth,vUv).r,uRange.x,uRange.y);
    float grain = fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
    float dist = z * length(ray);
    float sun = clamp(dot(normalize(ray),uSunDir),0.,1.);
    float glare = pow(sun,9.);
    vec2 r = uPixel * (uLying ? 3.75 : 3.6);
    vec4 cloud = texture2D(uAir,vUv)*0.32;
    cloud += 0.17 * (texture2D(uAir,vUv+r) + texture2D(uAir,vUv-r)
                   + texture2D(uAir,vUv+vec2(r.x,-r.y)) + texture2D(uAir,vUv+vec2(-r.x,r.y)));
    vec3 color = uLying ? cloud.rgb : texture2D(uColor,vUv).rgb;
    if (!uLying && z < 36.) {
      color *= 1. - vec3(1.,0.95,0.8) * cavity(z,grain) * (1.-smoothstep(17.,36.,z));
    }
    // Air lit through canopy openings, attenuated by the visible path so
    // the low resolution march cannot put a distant shaft over a near rock.
    float path = uLying ? cloud.a*32. : min(dist * 0.68,cloud.a*32.);
    float fog = 1. - exp(-0.0015 * max(0.,min(dist,75.) - 16.));
    color = mix(color,vec3(0.215,0.33,0.61),uLying ? 0.047 : fog);
    vec3 sunlight = vec3(1.,0.49,0.13);
    float shafts = max(0.,path - 2.7) * (0.00012 + 0.061 * glare * glare);
    shafts += 0.075 * glare * smoothstep(6.,14.,path);
    color += sunlight * (shafts + 0.48*exp((sun-1.)*87.)*(uLying ? 1. : smoothstep(8.,36.,dist)));
    color += max(vec3(0.),cloud.rgb-0.74) * 0.11;
    if (!uLying) color = mix(color,cloud.rgb,0.12*smoothstep(40.,150.,dist));
    if (uFilm) {
      gl_FragColor = vec4(max(vec3(0.),color),1.);
      return;
    }
    // Gentle lens falloff. Match the single AgX resolve in bear-close.
    vec2 xy = (vUv - 0.5) * vec2(1.16,0.92);
    color *= 1. - 0.74 * dot(xy,xy);
    // Keep the cold pine interior and the gold highlights distinct after AgX.
    color = max(vec3(0.),color*1.08 - vec3(0.004,0.005,0.006));
    gl_FragColor = vec4(color,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    float lum = dot(gl_FragColor.rgb,vec3(.21,.72,.07));
    gl_FragColor.rgb = mix(vec3(lum),gl_FragColor.rgb,1.15) + (grain-0.5)/210.;
  }
`;

export function buildValleyOptics(renderer, camera, sunLight, sunDir) {
  const type = renderer.extensions.has('EXT_color_buffer_float') ? THREE.HalfFloatType : THREE.UnsignedByteType;
  const hdr = new THREE.WebGLRenderTarget(1,1,{
    type, samples: 4, depthTexture: new THREE.DepthTexture(1,1,THREE.UnsignedIntType),
  });
  const air = new THREE.WebGLRenderTarget(1,1,{ type, depthBuffer: false });
  const uniforms = {
    uColor: { value: hdr.texture }, uAir: { value: air.texture }, uDepth: { value: hdr.depthTexture },
    uPixel: { value: new THREE.Vector2() }, uRange: { value: new THREE.Vector2(camera.near,camera.far) },
    uEye: { value: camera.position }, uRayMatrix: { value: new THREE.Matrix4() },
    uSunDir: { value: sunDir }, uShadow: { value: sunLight.shadow.matrix },
    uOccluders: { value: null }, uLying: { value: false }, uFilm: { value: false },
  };
  const shader = fragmentShader => new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false,
  });
  const volume = shader(AIR);
  const resolve = shader(RESOLVE);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(2,2),volume);
  const ortho = new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  screen.frustumCulled = false;
  return {
    target: hdr,
    resize(w,h) {
      hdr.setSize(w,h);
      air.setSize(Math.ceil(w/4),Math.ceil(h/4));
      uniforms.uPixel.value.set(1/w,1/h);
    },
    // With a film target, leave the picture linear for camera-film.mjs.
    resolve(lying, film = null) {
      uniforms.uOccluders.value = sunLight.shadow.map.texture;
      uniforms.uRayMatrix.value.extractRotation(camera.matrixWorld).multiply(camera.projectionMatrixInverse);
      uniforms.uLying.value = lying;
      renderer.setRenderTarget(air);
      screen.material = volume;
      renderer.render(screen,ortho);
      renderer.setRenderTarget(film);
      uniforms.uFilm.value = Boolean(film);
      screen.material = resolve;
      renderer.render(screen,ortho);
    },
    dispose() {
      hdr.dispose();
      air.dispose();
      volume.dispose();
      resolve.dispose();
      screen.geometry.dispose();
    },
  };
}
