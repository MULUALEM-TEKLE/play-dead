import * as T from 'three';

const globe = /* glsl */`
  varying vec3 axis;
  void main(){
    axis = normal;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }
`;

const iris = /* glsl */`
  varying vec3 axis;
  void main(){
    vec3 n = normalize(axis);
    vec2 disc = n.xy;
    float r = length(disc);
    float a = atan(disc.y,disc.x);
    float rays = sin(118.*a+3.*sin(a*21.)+9.*r)*sin(57.*a-5.*r)
               + 0.54*sin(221.*a+sin(a*91.)*2.+4.*r) + 0.65*cos(51.*a+r*13.);
    float freckles = pow(max(0.,sin(a*24.+sin(73.*a)+r*18.)),5.);
    float ring = smoothstep(0.35,0.58,r) - smoothstep(0.59,0.69,r);
    vec3 bronze = mix(vec3(0.13,0.043,0.016),vec3(0.6,0.31,0.098),0.24+0.73*ring);
    bronze *= (0.94+0.34*rays-0.27*freckles);
    vec3 color = mix(vec3(0.004,0.002,0.002),bronze,smoothstep(0.355,0.374,r));
    color *= 0.38 + 0.62*smoothstep(0.37,0.425,r);
    color = mix(color,vec3(0.028,0.017,0.02),smoothstep(0.58,0.68,r));
    color *= 1.-0.87*smoothstep(-0.30,0.51,disc.y);
    gl_FragColor = vec4(color,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const opticalVertex = /* glsl */`
  varying vec3 axis, worldPoint, worldNormal;
  void main() {
    axis = normal;
    worldNormal = normalize(mat3(modelMatrix)*normal);
    worldPoint = (modelMatrix*vec4(position,1.)).xyz;
    gl_Position = projectionMatrix*viewMatrix*vec4(worldPoint,1.);
  }
`;

// The outer shell is fixed to the orbit. The globe can dart underneath.
// The upper and lower margins meet above centre. The inner membrane sweeps
// separately, from the bill out, briefly veiling the iris with pearl white.
const optical = /* glsl */`
  uniform float lid, third, side;
  uniform samplerCube winter;
  varying vec3 axis, worldPoint, worldNormal;
  void main(){
    vec3 n = normalize(axis);
    vec3 V = normalize(cameraPosition-worldPoint);
    vec3 N = normalize(worldNormal);
    vec2 p = vec2(n.x*side,n.y);
    float arch = sqrt(max(0.,1.-p.x*p.x*1.66));
    float top = mix(0.58,0.33,lid)*arch+0.18*p.x;
    float bottom = mix(-0.52,0.35,lid)*arch+0.18*p.x;
    float fold = max(bottom-p.y,p.y-top);
    float aperture = smoothstep(-0.012,0.012,fold);
    float seam = smoothstep(0.045,0.08,abs(fold));
    float pleats = sin(fold*40. + 1.6*sin(p.x*8.) + sin(55.*p.x)*0.4);
    vec3 rim = mix(vec3(0.044,0.019,0.014),vec3(0.133,0.083,0.064),seam);
    rim *= (0.66 + 0.066*pleats + 0.064*sin(fold*114.+p.x*5.+1.2*sin(p.x*29.)));
    rim += vec3(0.089,0.061,0.047)*exp(-1400.*pow(abs(fold-0.034),2.));
    rim *= 0.65+0.52*smoothstep(-0.4,0.75,dot(N,normalize(vec3(-0.6,0.7,0.45))));
    float crease = exp(-760.*pow(abs(p.y-top),2.)) * smoothstep(0.42,0.99,lid);
    rim *= 1. - 0.87*crease;
    float film = 1.-smoothstep(-0.032,0.01,p.x+0.31*p.y*p.y+1.-2.*third);
    vec3 R = reflect(-V,N);
    float sky = smoothstep(-0.11,0.35,R.y);
    vec3 clearing = textureCube(winter,R,0.3).rgb;
    float sparkle = smoothstep(0.976,0.999,dot(R,normalize(V+vec3(0.48,0.5,0.07))));
    // Open sky above the bank reflected high on the fixed cornea. Leave
    // this attached to the socket when the iris glances underneath.
    vec2 skyGap = n.xy + 0.045*V.xy - vec2(-0.15*side,0.145);
    float windowLight = exp(-dot(skyGap,skyGap)*61.);
    float glint = 1.-smoothstep(.043,.070,length(skyGap*vec2(.86,1.27)));
    float pin = smoothstep(0.998,1.,dot(R,normalize(V+vec3(0.25,0.40,0.06))));
    float edge = pow(1.-max(dot(N,V),0.),3.);
    float weight = 0.09 + 0.23*sky + 0.26*edge;
    vec3 color = clearing*(0.15+0.35*sky);
    color += windowLight*vec3(.31,.43,.64) + (glint+sparkle+pin)*vec3(2.6,2.4,2.);
    weight = max(weight,0.22*windowLight+0.74*max(glint,max(sparkle,pin)));
    color = mix(color,vec3(0.65,0.74,0.78),film);
    weight = mix(weight,0.82,film);
    color = mix(color,rim,aperture);
    gl_FragColor = vec4(color,mix(weight,1.,aperture));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function buildEyes(bones, light) {
  const head = bones.Bip01_Head;
  const eyes = [];
  let triangles = 0;
  for (const side of [-1,1]) {
    const eye = bones[side > 0 ? 'BN_Eye_L' : 'BN_Eye_R'];
    const orbit = new T.Group();
    orbit.position.copy(eye.getWorldPosition(new T.Vector3())).add(new T.Vector3(0.0041*side,0,0.001));
    orbit.rotation.set(-0.04,side*1.15,0,'YXZ');
    head.attach(orbit);
    const sphere = new T.Mesh(new T.SphereGeometry(0.0162,24,16),
      new T.ShaderMaterial({vertexShader:globe,fragmentShader:iris}));
    orbit.add(sphere);
    const uniforms = { side:{value:side}, lid:{value:0}, third:{value:0}, winter:light.uWinter };
    const dome = new T.SphereGeometry(0.01656,32,12,0,Math.PI*2,0,1.19);
    dome.rotateX(Math.PI/2);
    const cornea = new T.Mesh(dome,new T.ShaderMaterial({
      vertexShader:opticalVertex,fragmentShader:optical,uniforms,transparent:true,depthWrite:false,
    }));
    cornea.renderOrder = 4;
    orbit.add(cornea);
    eyes.push({sphere,uniforms,side});
    triangles += (sphere.geometry.index.count + dome.index.count)/3;
  }
  return {
    triangles,
    set({lid,membrane,glance,tilt,fluster}) {
      for (const {sphere,uniforms,side} of eyes) {
        sphere.rotation.set(0.055 + 0.17*fluster + 0.0015*tilt,glance*0.66-0.095*side,0,'YXZ');
        uniforms.lid.value = lid;
        uniforms.third.value = membrane;
      }
    },
  };
}
