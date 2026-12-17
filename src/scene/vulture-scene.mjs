import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { createPlace, DEFAULT_PLACE } from './place.mjs';
import { VulturePose } from './vulture-pose.mjs';
import { dressVulture } from './vulture-surface.mjs';

const v = (x, y, z) => new T.Vector3(x,y,z);
const position = bone => bone.getWorldPosition(v());
const ease = T.MathUtils.smootherstep;

// Pass model bytes from the host. The actor itself never requests a file.
export async function createVulture(bytes, light) {
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
  const mesh = gltf.scene.getObjectByProperty('isSkinnedMesh', true);
  if (!mesh) throw new Error('Vulture requires a skinned mesh');
  gltf.scene.updateMatrixWorld(true);
  const motion = new VulturePose(gltf, mesh);
  const surface = dressVulture(mesh, motion, light);
  mesh.frustumCulled = false;
  mesh.castShadow = mesh.receiveShadow = true;
  return {
    root: gltf.scene, mesh, motion, stats: surface.stats,
    set(t, blinkAt = Infinity, visit) {
      const state = motion.set(t, blinkAt, visit);
      surface.set(t, state);
      gltf.scene.updateMatrixWorld(true);
      return state;
    },
    dispose() {
      gltf.scene.removeFromParent();
      gltf.scene.traverse(node => {
        if (!node.isMesh) return;
        node.geometry.dispose();
        node.material.map?.dispose();
        node.material.dispose();
      });
      mesh.skeleton.dispose();
    },
  };
}

export async function createVultureScene(canvas, bytes, place = DEFAULT_PLACE) {
  const renderer = new T.WebGLRenderer({ canvas, antialias:true, powerPreference:'high-performance', preserveDrawingBuffer:true });
  renderer.setSize(1920,1080,false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.toneMapping = T.AgXToneMapping;
  renderer.toneMappingExposure = 1.20;
  const scene = new T.Scene();
  scene.fog = new T.FogExp2('#8ea4ba',0.018);
  const camera = new T.PerspectiveCamera(44,16/9,0.015,80);
  const light = {
    uTime: { value:0 },
    uSunDir: { value:v(0.31,0.48,-0.82).normalize() },
    uSunColor: { value:new T.Color('#ffbc67').multiplyScalar(3.4) },
    uFillDir: { value:v(-0.28,-0.56,0.78).normalize() },
    uFillColor: { value:new T.Color('#d0e0f3').multiplyScalar(1.3) },
  };
  scene.add(new T.HemisphereLight('#6a92c4','#56789c',0.34));
  function key(hex, power, direction) {
    const lamp = new T.DirectionalLight(hex,power);
    lamp.target.position.set(0,0.45,0.2);
    lamp.position.copy(lamp.target.position).addScaledVector(direction,8);
    scene.add(lamp,lamp.target);
    return lamp;
  }
  const sun = key('#ffd296',3.25,light.uSunDir.value);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera,{near:2, far:16, left:-1.8, right:1.8, top:1.8, bottom:-1.8});
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.006;
  key('#8ec2f4',1.48,light.uFillDir.value);
  key('#8ec0ee',0.68,v(-0.84,0.36,-0.4).normalize());
  key('#fff2d9',0.68,v(0.73,0.82,0.65).normalize());
  const env = createPlace(place,scene,renderer,light);
  light.uWinter = { value:env.reflection };
  const actor = await createVulture(bytes,light);
  const { bones } = actor.motion;
  scene.add(actor.root);

  function draw(t, view = 'clip', blinkAt = Infinity) {
    const state = actor.set(t, blinkAt);
    light.uTime.value = t;
    const eyeL = position(bones.BN_Eye_L), eyeR = position(bones.BN_Eye_R);
    const eye = eyeL.clone().lerp(eyeR,0.5);
    let target = v(0,0.52,0.15), fov = 39;
    if (view === 'rear') camera.position.set(0.6,0.75,-2.03);
    else if (view === 'shoulder') {
      camera.position.set(1.22,0.94,0.82);
      target.set(0,0.55,0.12);
      fov = 29;
    } else if (view === 'ruff') {
      camera.position.set(0.42,0.58,1.04);
      target.set(0,0.705,0.26);
      fov = 36;
    } else if (view === 'standing') camera.position.set(0.91,0.54,1.91);
    else if (view === 'side') camera.position.set(1.99,0.52,0.16);
    else if (view === 'open') {
      camera.position.set(0.03,0.46,3.20);
      target.set(0,0.66,0.18);
      fov = 40;
    } else if (view === 'lean') {
      camera.position.copy(eye).addScaledVector(v(0.02,-0.67,1).normalize(),0.4);
      target = eye.clone().add(v(-0.004,-0.021,0));
      fov = 31;
    } else {
      const close = ease(t,3.4,5.69) - ease(t,7.88,9.37);
      const far = 1 - ease(t,1.86,3.33) + ease(t,9.45,10.46);
      const arrive = 1 - ease(t,-0.24,1.35);
      const leave = ease(t,10.13,11.65);
      camera.position.set(0.46+0.16*far,0.23,2.19+0.71*far).lerp(v(0.022,0.087,1.35),close);
      target.set(0,0.56+0.15*far+2.02*arrive+2.3*leave,0.21-2.1*arrive+0.71*leave);
      target.x += 0.58*leave - 0.51*ease(t,11.36,12.05);
      target.lerp(v(eye.x*0.58,eye.y-0.023+0.036*state.peck,eye.z-0.01),close);
      fov = 42 + 7*close + 4*far;
    }
    camera.fov = fov;
    camera.updateProjectionMatrix();
    camera.lookAt(target);
    for (const [i, side] of ['L','R'].entries()) {
      env.pawContacts?.[i].copy(position(bones['Bip01_'+side+'_Toe1']));
    }
    env.update(1/60,t,camera,camera.position.distanceTo(eye),1080);
    renderer.render(scene,camera);
    return { time:t, eyeDistance:camera.position.distanceTo(eye), ...state };
  }
  return { actor, draw, renderer, camera, scene,
    dispose() {
      actor.dispose();
      env.dispose();
      sun.shadow.dispose();
      renderer.dispose();
    },
  };
}
