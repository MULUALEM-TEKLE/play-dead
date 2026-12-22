import * as T from 'three';
import { ValleyScene } from './valley-scene.mjs';
import { buildColdAir } from './bear-close-env.mjs';
import { buildCameraFilm } from './camera-film.mjs';

// From here the player can turn their head, but cannot move. Capture the
// distant bank once at that eye point. Keep the actual snow mesh under
// the animals live, so it receives their shadows and fresh tracks.
export async function riverPlace(stage, eye, renderer, width, height, pixelRatio) {
  const valley = new ValleyScene(stage.canvas);
  await valley.load({ renderer, width, height, pixelRatio });
  const { trail } = valley.terrain;
  const { scene, camera, sharedUniforms, sunLight } = stage;
  const eyeWorld = trail.origin.clone().add(eye);
  scene.fog = valley.scene.fog;
  scene.environment = valley.scene.environment;
  sharedUniforms.uSunDir = valley.sharedUniforms.uSunDir;
  sunLight.color.copy(valley.sunLight.color);
  sunLight.intensity = valley.sunLight.intensity;
  sharedUniforms.uSunColor.value.copy(sunLight.color).multiplyScalar(3.4);
  sunLight.position.copy(sunLight.target.position).addScaledVector(sharedUniforms.uSunDir.value,8);
  camera.far = valley.camera.far;
  const resolution = 2048;
  const cube = new T.WebGLCubeRenderTarget(resolution,{
    type: T.HalfFloatType, generateMipmaps: true, minFilter: T.LinearMipmapLinearFilter,
  });
  const probe = new T.CubeCamera(0.035, camera.far, cube);
  probe.coordinateSystem = renderer.coordinateSystem;
  probe.updateCoordinateSystem();
  const hide = [valley.atmo.group, valley.forest.heroes, valley.props.understory, valley.terrain.shoreIceGroup];
  valley.forest.backdrop(true);
  for (const [i, cam] of probe.children.entries()) {
    cam.position.copy(eyeWorld);
    cam.updateMatrixWorld(true);
    valley.forest.cull(cam);
    valley.atmo.update(cam,resolution,false);
    valley.atmo.snowPoints.visible = false;
    cube.texture.generateMipmaps = i === 5;
    valley.water.renderFrame(cam,0,cube,hide,[valley.forest.group,valley.sky.group],i);
  }
  valley.forest.backdrop(false);
  renderer.setRenderTarget(null);
  // A fixed eye needs just a rotation to look in any direction.
  const backdrop = new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
    uniforms: { bend: {value:cube.texture} },
    depthWrite: false, depthTest: false,
    vertexShader: `
      varying vec3 ray;
      void main() {
        gl_Position = vec4(position.xy,1.,1.);
        ray = transpose(mat3(viewMatrix)) * (inverse(projectionMatrix)*gl_Position).xyz;
      }`,
    fragmentShader: `
      uniform samplerCube bend;
      varying vec3 ray;
      void main() {
        gl_FragColor = vec4(textureLod(bend,ray,0.).rgb,1.);
      }`,
  }));
  backdrop.renderOrder = -100;
  backdrop.frustumCulled = false;
  scene.add(backdrop);

  const { geometry } = valley.terrain.terrainMesh;
  const material = valley.terrain.trailMaterial();
  const patch = new T.BufferGeometry();
  for (const [name,attr] of Object.entries(geometry.attributes)) patch.setAttribute(name,attr);
  const indices = [], pos = geometry.attributes.position, tri = geometry.index.array;
  for (let i=0; i<tri.length; i+=3) {
    const x = pos.getX(tri[i])-trail.origin.x, z = pos.getZ(tri[i])-trail.origin.z;
    if (x > -1.65 && x < 1.94 && z > -11 && z < 2) indices.push(tri[i],tri[i+1],tri[i+2]);
  }
  patch.setIndex(indices);
  const near = new T.Mesh(patch,material);
  near.position.copy(trail.origin).negate();
  near.receiveShadow = true;
  scene.add(near);
  const air = buildColdAir(scene,sharedUniforms,cube.texture);
  const film = buildCameraFilm(renderer,camera);
  film.fit();
  valley.film = film;
  function groundView() {
    renderer.shadowMap.needsUpdate = true;
    renderer.setRenderTarget(film.target);
    renderer.render(scene,camera);
  }

  // A cold Metal pipeline can stall the first frame of the next visit
  // even when all programs are compiled. Draw the waiting visitor into
  // one pixel occasionally. The live pass clears it before presentation.
  let nextWarm = 0;
  function keepReady(t, fly) {
    if (t < nextWarm) return;
    const bear = stage.bearRigRoot;
    const visitor = stage.visit?.actor.root;
    if (!fly && (!visitor || visitor.visible)) return;
    nextWarm = t + 0.8;
    const visible = bear.visible;
    bear.visible = fly;
    if (visitor) visitor.visible = true;
    const { target } = film;
    target.viewport.set(0,0,1,1);
    target.scissor.set(0,0,1,1);
    target.scissorTest = true;
    groundView();
    target.scissorTest = false;
    target.viewport.set(0,0,target.width,target.height);
    bear.visible = visible;
    if (visitor) visitor.visible = false;
  }
  return {
    ...air, valley, trail, pawContacts: trail.paws, pace: film.pace,
    get detail() { return film.scale; },
    draw(t, fly, bird) {
      trail.uniforms.uBird.value = bird;
      film.fit();
      if (!bird) keepReady(t, fly != null);
      if (fly != null) {
        valley.time = t;
        valley.setView({ view:'fly', flyProgress:fly, renderNow:false });
        // Descend into the same clearing and tilt up before handing the view
        // to the fixed eye. Match its position, orientation and field of view.
        if (fly > 0.65) {
          const u = T.MathUtils.smootherstep(fly, 0.65, 1);
          const lens = valley.camera;
          lens.position.lerp(eyeWorld, u);
          lens.quaternion.slerp(camera.quaternion, u);
          lens.fov = T.MathUtils.lerp(lens.fov, camera.fov, u);
          lens.updateProjectionMatrix();
          lens.updateMatrixWorld(true);
        }
        valley._render();
        film.develop(t);
      } else {
        renderer.info.reset();
        groundView();
        film.develop(t,stage.poseState.focusDist);
      }
    },
    dispose() {
      backdrop.geometry.dispose();
      backdrop.material.dispose();
      material.dispose();
      patch.dispose();
      air.dispose();
      cube.dispose();
      film.dispose();
      valley.dispose();
    },
  };
}
