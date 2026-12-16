/**
 * Realistic snowy mountain river valley scene for Play Dead (`--scene valley`).
 *
 * Exposes one clean scene interface:
 *   - load(options)
 *   - update(dtSec)
 *   - dispose()
 *   - setView(nameOrOptions)   // 'wide' | 'down' | 'lying' | 'fly'
 *
 * Keeps the golden-hour winter light colour and exact sun direction from
 * src/scene/bear-close-env.mjs & src/scene/bear-close-scene.mjs.
 */

import * as THREE from 'three';
import {
  CLEARING_POS,
  VALLEY_SUN_DIR,
  clamp,
  generateValleyRocks,
  groundHeight,
  riverCenter,
} from './valley-geo.mjs';
import { buildValleySky } from './valley-sky.mjs';
import { buildValleyTerrain } from './valley-terrain.mjs';
import { buildValleyProps } from './valley-props.mjs';
import { buildValleyWater } from './valley-water.mjs';
import { buildValleyForest } from './valley-trees.mjs';
import { buildValleyAtmosphere } from './valley-atmo.mjs';

export const VALLEY_VIEWS = ['wide', 'down', 'lying'];

function loadTextureAsync(loader, url, { srgb = false, repeat = true, anisotropy = 8 } = {}) {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => {
        if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
        if (repeat) {
          tex.wrapS = THREE.RepeatWrapping;
          tex.wrapT = THREE.RepeatWrapping;
        }
        tex.anisotropy = anisotropy;
        tex.needsUpdate = true;
        resolve(tex);
      },
      undefined,
      (err) => reject(err || new Error(`Failed to load ${url}`)),
    );
  });
}

function smootherstep(t) {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

/**
 * Compute deterministic camera poses for the three required views:
 *   - `wide`:  along the snowy river valley toward the golden mountain pass
 *   - `down`:  3.0 m over the snow clearing where the body lies (with animal tracks)
 *   - `lying`: player's eyes on their back looking up into the spruce trees and sky
 */
export function computeValleyViewPose(viewName) {
  const clearY = groundHeight(CLEARING_POS.x, CLEARING_POS.z);

  if (viewName === 'down') {
    // Exactly 3.0 m above the snow clearing where the body lies (showing tracks, snow drifts & river bank)
    return {
      position: new THREE.Vector3(CLEARING_POS.x + 1.55, clearY + 3.0, CLEARING_POS.z + 2.85),
      target: new THREE.Vector3(CLEARING_POS.x - 0.65, clearY + 0.02, CLEARING_POS.z - 0.65),
      fov: 48,
    };
  }

  if (viewName === 'lying') {
    // Player lying supine in the snow hollow looking up into the open sky cathedral & golden sun!
    // Pitch ~33° up along (+0.18, +0.54, -0.82) puts the glowing golden winter sun cleanly in
    // the upper-right third framed by snow-laden spruce spires — ready for the bear's head!
    const eyeY = clearY + 0.24;
    return {
      position: new THREE.Vector3(CLEARING_POS.x, eyeY, CLEARING_POS.z),
      target: new THREE.Vector3(CLEARING_POS.x + 2.8, eyeY + 8.6, CLEARING_POS.z - 12.8),
      fov: 48,
    };
  }

  // Default: `wide` — sweeping hero composition looking upstream along the curved river & jagged peaks!
  const wideZ = 24.5;
  const wideX = riverCenter(wideZ) + 4.0;
  return {
    position: new THREE.Vector3(wideX, 3.85, wideZ),
    target: new THREE.Vector3(riverCenter(-45) + 0.4, 3.95, -56.0),
    fov: 46,
  };
}

export class ValleyScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.sunLight = null;
    this.fillLight = null;
    this.hemiLight = null;

    this.sky = null;
    this.terrain = null;
    this.props = null;
    this.water = null;
    this.forest = null;
    this.atmo = null;
    this.textures = null;
    this.disposables = [];

    this.loaded = false;
    this.disposed = false;
    this.time = 0;

    this.currentView = 'wide';
    this.flyMode = false;
    this.flyDurationSec = 8.0;
    this.flyElapsedSec = 0;

    // Exact sun direction & warm golden-hour colour from bear-close-scene.mjs
    this.sharedUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: new THREE.Vector3(...VALLEY_SUN_DIR).normalize() },
      uSunColor: { value: new THREE.Color('#ffbc67').multiplyScalar(3.4) },
      uFillColor: { value: new THREE.Color('#d0e0f3').multiplyScalar(1.3) },
    };

    // Smooth camera spline from `wide` along the river into `down` (8-second opening move)
    const pWide = computeValleyViewPose('wide');
    const pDown = computeValleyViewPose('down');
    this._flyPosCurve = new THREE.CatmullRomCurve3([
      pWide.position.clone(),
      new THREE.Vector3(riverCenter(14) + 2.4, 3.65, 14.5),
      new THREE.Vector3(riverCenter(4) + 5.8, 3.45, 6.2),
      pDown.position.clone(),
    ]);
    this._flyLookCurve = new THREE.CatmullRomCurve3([
      pWide.target.clone(),
      new THREE.Vector3(riverCenter(-18) + 2.8, 1.55, -20.0),
      new THREE.Vector3(CLEARING_POS.x - 1.2, 0.85, -3.5),
      pDown.target.clone(),
    ]);
    this._tmpDrawSize = new THREE.Vector2();
    this._tmpPos = new THREE.Vector3();
    this._tmpLook = new THREE.Vector3();
  }

  async load({ width, height, pixelRatio } = {}) {
    if (this.disposed) return { ok: false, reason: 'Scene disposed.' };

    const w = width || window.innerWidth || 1280;
    const h = height || window.innerHeight || 800;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    const dpr = pixelRatio ?? Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Exact tone mapping & exposure from bear-close-scene.mjs (single AgX curve!)
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.20;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    // Horizon-matched cool winter valley fog (sky dome & mountains have fog: false)
    this.scene.fog = new THREE.FogExp2('#8ea9c4', 0.0056);
    this.camera = new THREE.PerspectiveCamera(46, w / h, 0.1, 820);

    // Lighting rig matching bear-close-scene.mjs: low golden sun + deep cold-blue shade contrast!
    this.hemiLight = new THREE.HemisphereLight('#5c8ac4', '#314c70', 0.36);
    this.scene.add(this.hemiLight);

    const sunDir = this.sharedUniforms.uSunDir.value;
    this.sunLight = new THREE.DirectionalLight('#ffca82', 4.45);
    this.sunLight.position.copy(sunDir).multiplyScalar(86.0).add(new THREE.Vector3(0, 0, -4));
    this.sunLight.target.position.set(0, 0, -6);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 14;
    this.sunLight.shadow.camera.far = 185;
    this.sunLight.shadow.camera.left = -46;
    this.sunLight.shadow.camera.right = 46;
    this.sunLight.shadow.camera.top = 46;
    this.sunLight.shadow.camera.bottom = -46;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight, this.sunLight.target);

    // Cool alpine blue bounce light from the snow & shaded sky side
    this.fillLight = new THREE.DirectionalLight('#78b4ef', 0.42);
    this.fillLight.position.set(-sunDir.x * 45, 22, -sunDir.z * 45);
    this.fillLight.target.position.set(0, 0, -6);
    this.scene.add(this.fillLight, this.fillLight.target);

    // Load CC0 Poly Haven terrain textures + Sierra Water CC BY froth map
    const texLoader = new THREE.TextureLoader();
    const [pebbles, pebblesN, gravel, rock, rockN, cliff, cliffN, froth] = await Promise.all([
      loadTextureAsync(texLoader, '/assets/valley/dry_river_pebbles_diff.webp', { srgb: true }),
      loadTextureAsync(texLoader, '/assets/valley/dry_river_pebbles_nor_gl.webp', { srgb: false }),
      loadTextureAsync(texLoader, '/assets/valley/gravelly_sand_diff.webp', { srgb: true }),
      loadTextureAsync(texLoader, '/assets/valley/rock_boulder_dry_diff.webp', { srgb: true }),
      loadTextureAsync(texLoader, '/assets/valley/rock_boulder_dry_nor_gl.webp', { srgb: false }),
      loadTextureAsync(texLoader, '/assets/valley/marble_cliff_05_diff.webp', { srgb: true }),
      loadTextureAsync(texLoader, '/assets/valley/marble_cliff_05_nor_gl.webp', { srgb: false }),
      loadTextureAsync(texLoader, '/assets/valley/froth.webp', { srgb: false }),
    ]);

    if (this.disposed) {
      [pebbles, pebblesN, gravel, rock, rockN, cliff, cliffN, froth].forEach((t) => t.dispose());
      return { ok: false, reason: 'Scene disposed during texture load.' };
    }

    this.textures = { pebbles, pebblesN, gravel, rock, rockN, cliff, cliffN, froth };
    this.disposables.push(pebbles, pebblesN, gravel, rock, rockN, cliff, cliffN, froth);

    // Build sky + distant mountains + PMREM cubemap FIRST so materials get full IBL
    this.sky = buildValleySky(this.scene, this.renderer, sunDir, cliff, cliffN);

    // Build snow terrain, shore ice, and animal tracks
    this.terrain = buildValleyTerrain(this.scene, sunDir, this.textures);

    // Build snow-capped river & bank boulders + fallen logs
    const rocks = generateValleyRocks();
    this.props = buildValleyProps(this.scene, sunDir, rocks, this.textures);

    // Build Sierra Water river (planar reflection + depth refraction + wakes + optics)
    this.renderer.getDrawingBufferSize(this._tmpDrawSize);
    this.water = buildValleyWater(
      this.scene,
      this.renderer,
      sunDir,
      this.sunLight,
      rocks,
      froth,
      this._tmpDrawSize.x,
      this._tmpDrawSize.y,
    );

    // Build TreeGen Studio spruce forest + our branch-top snow shader + far impostors
    this.forest = await buildValleyForest(this.scene, this.sharedUniforms);
    if (this.disposed) {
      this.dispose();
      return { ok: false, reason: 'Scene disposed during forest load.' };
    }

    // Build river mist & optical falling snow
    this.atmo = buildValleyAtmosphere(this.scene, this.sharedUniforms);

    this.loaded = true;
    this.setView('wide');

    // Bake initial shadow map & warm shaders cleanly before first measured frame
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.compile(this.scene, this.camera);
    this._render(0);

    return {
      ok: true,
      stats: {
        treeSource: this.forest.source,
        treeCounts: this.forest.counts,
        rockCount: this.props.rockCount,
        trackCount: this.terrain.trackCount,
      },
    };
  }

  /**
   * Switch camera to 'wide', 'down', 'lying', or 'fly' (8s smooth wide -> down move).
   */
  setView(viewOrOptions) {
    const opts = typeof viewOrOptions === 'string' ? { view: viewOrOptions } : viewOrOptions || {};
    const view = opts.view || this.currentView || 'wide';

    if (opts.resetClock) {
      this.time = opts.time ?? 0;
    }

    if (view === 'fly') {
      this.currentView = 'fly';
      this.flyMode = true;
      this.flyElapsedSec = opts.flyProgress != null ? opts.flyProgress * this.flyDurationSec : 0;
      this._applyFlyCamera(this.flyElapsedSec / this.flyDurationSec);
    } else {
      const valid = VALLEY_VIEWS.includes(view) ? view : 'wide';
      this.currentView = valid;
      this.flyMode = false;
      const pose = computeValleyViewPose(valid);
      this.camera.position.copy(pose.position);
      this.camera.fov = pose.fov;
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(pose.target);
    }

    if (this.loaded && opts.renderNow !== false) {
      this._render(0);
    }
  }

  _applyFlyCamera(rawProgress) {
    const u = smootherstep(rawProgress);
    this._flyPosCurve.getPoint(u, this._tmpPos);
    this._flyLookCurve.getPoint(u, this._tmpLook);
    this.camera.position.copy(this._tmpPos);
    this.camera.fov = 46;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this._tmpLook);
  }

  resize(width, height) {
    if (!this.renderer || !this.camera) return;
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.renderer.getDrawingBufferSize(this._tmpDrawSize);
    this.water?.resize(this._tmpDrawSize.x, this._tmpDrawSize.y);
  }

  update(dtSec) {
    if (!this.loaded || this.disposed) return;
    const dt = Math.min(Math.max(dtSec || 0, 0), 0.1);
    this.time += dt;
    if (this.flyMode) {
      this.flyElapsedSec = Math.min(this.flyDurationSec, this.flyElapsedSec + dt);
      this._applyFlyCamera(this.flyElapsedSec / this.flyDurationSec);
    }
    this._render(dt);
  }

  stepFixed(dtSec) {
    if (!this.loaded || this.disposed) return;
    const dt = Math.max(0, dtSec || 0);
    this.time += dt;
    if (this.flyMode) {
      this.flyElapsedSec = Math.min(this.flyDurationSec, this.flyElapsedSec + dt);
      this._applyFlyCamera(this.flyElapsedSec / this.flyDurationSec);
    }
    this._render(dt);
  }

  _render() {
    this.sharedUniforms.uTime.value = this.time;
    this.renderer.getDrawingBufferSize(this._tmpDrawSize);
    this.atmo.update(this.camera, this._tmpDrawSize.y);

    // Keep shadow map static after first bake unless needed (trees sway tiny cm, huge perf win!)
    // Actually keep autoUpdate false after the first few frames so shadow pass costs 0 ms per frame!
    if (this.time > 0.1 && this.renderer.shadowMap.autoUpdate) {
      this.renderer.shadowMap.autoUpdate = false;
    }

    // Hide camera-space snow particles & mist during water passes, AND hide above-water
    // forest during the underwater riverbed refraction pass (massive GPU speedup!).
    this.water.renderFrame(
      this.camera,
      this.time,
      [this.atmo.snowPoints, this.atmo.mistMesh],
      [this.forest.group],
    );
  }

  getDebugInfo() {
    const clearY = groundHeight(CLEARING_POS.x, CLEARING_POS.z);
    if (this.renderer) this.renderer.getDrawingBufferSize(this._tmpDrawSize);
    return {
      loaded: this.loaded,
      view: this.currentView,
      flyMode: this.flyMode,
      flyProgress: Number((this.flyElapsedSec / this.flyDurationSec).toFixed(4)),
      time: Number(this.time.toFixed(3)),
      drawingBuffer: { width: this._tmpDrawSize.x, height: this._tmpDrawSize.y },
      cameraPos: this.camera
        ? [
            Number(this.camera.position.x.toFixed(2)),
            Number(this.camera.position.y.toFixed(2)),
            Number(this.camera.position.z.toFixed(2)),
          ]
        : null,
      heightAboveClearingM: this.camera
        ? Number((this.camera.position.y - clearY).toFixed(2))
        : null,
      treeSource: this.forest?.source ?? null,
      treeCounts: this.forest?.counts ?? null,
      rockCount: this.props?.rockCount ?? 0,
      trackCount: this.terrain?.trackCount ?? 0,
      rendererInfo: this.renderer
        ? {
            calls: this.renderer.info.render.calls,
            triangles: this.renderer.info.render.triangles,
            textures: this.renderer.info.memory.textures,
          }
        : null,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.loaded = false;
    this.atmo?.dispose?.();
    this.forest?.dispose?.();
    this.water?.dispose?.();
    this.props?.dispose?.();
    this.terrain?.dispose?.();
    this.sky?.dispose?.();
    for (const d of this.disposables) d?.dispose?.();
    this.disposables.length = 0;
    this.renderer?.dispose?.();
    this.renderer = null;
  }
}
