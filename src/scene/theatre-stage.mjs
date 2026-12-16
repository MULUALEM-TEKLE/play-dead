/**
 * Felt-and-paper miniature theatre stage for Play Dead.
 *
 * Perspective: you lie on your back in a snowy forest clearing looking up at
 * the twilight storybook sky, surrounded by cut-paper pines, snowbanks, hanging
 * paper stars, a layered cardstock crescent moon, subtle theatre proscenium
 * curtains, drifting paper snowflakes, and visible cold-air breath steam!
 */

import * as THREE from 'three';
import {
  createCardstockTextures,
  createSnowTextures,
  createSnowflakeTexture,
  createSteamTexture,
  createWoodTexture,
} from './textures.mjs';
import { BearPuppet } from './bear-puppet.mjs';
import { ROUND_PHASES, isPulseReadingValid } from '../game/bear-round.mjs';

export class TheatreStage {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#132433');
    this.scene.fog = new THREE.FogExp2('#162a3b', 0.055);

    // Upward snow-lying POV camera: low in the snowbank looking up at the bear's expressive face & starry sky!
    this.camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 45);
    this.baseCameraPos = new THREE.Vector3(0, 0.56, 3.42);
    this.baseLookTarget = new THREE.Vector3(0, 1.52, -0.05);
    this._headTarget = new THREE.Vector3();
    this.camera.position.copy(this.baseCameraPos);
    this.camera.lookAt(this.baseLookTarget);

    this.time = 0;
    this.steamCooldown = 0;
    this.heartbeatGlow = 0;
    this.lastBeatPhase = 0;

    this._setupLights();
    this._buildSkyAndMoon();
    this._buildSnowGroundAndPines();
    this._buildTheatreFrame();
    this._buildSnowflakes();
    this._buildBreathSteam();

    this.bear = new BearPuppet();
    this.scene.add(this.bear.root);
  }

  _setupLights() {
    // 1. Twilight sky + warm footlight hemisphere fill (characters are NEVER black silhouettes)
    const hemi = new THREE.HemisphereLight('#8dbbe6', '#5e4332', 0.95);
    this.scene.add(hemi);

    // 2. Warm amber puppet-theatre key light from upper front-right (casts crisp soft shadows)
    this.keyLight = new THREE.DirectionalLight('#ffdfb0', 2.05);
    this.keyLight.position.set(2.8, 4.4, 3.6);
    this.keyLight.castShadow = true;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 0.5;
    this.keyLight.shadow.camera.far = 16;
    this.keyLight.shadow.camera.left = -3.8;
    this.keyLight.shadow.camera.right = 3.8;
    this.keyLight.shadow.camera.top = 3.8;
    this.keyLight.shadow.camera.bottom = -2.2;
    this.keyLight.shadow.bias = -0.0008;
    this.scene.add(this.keyLight);

    // 3. Cool moonlit rim light from upper back-left carving fuzzy felt silhouette!
    const rimLight = new THREE.DirectionalLight('#86cbff', 1.35);
    rimLight.position.set(-3.2, 4.2, -3.5);
    this.scene.add(rimLight);

    // 4. Gentle warm snow-bounce / face fill near player so close-up eyes sparkle warmly
    this.faceFill = new THREE.PointLight('#ffe4c2', 1.85, 9.5, 1.4);
    this.faceFill.position.set(0.42, 1.55, 3.15);
    this.scene.add(this.faceFill);
  }

  _buildSkyAndMoon() {
    // Painted storybook paper-theatre backdrop dome
    const skyCanvas = document.createElement('canvas');
    skyCanvas.width = 512;
    skyCanvas.height = 512;
    const ctx = skyCanvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0.0, '#0c1824');
    grad.addColorStop(0.35, '#152a3d');
    grad.addColorStop(0.68, '#234257');
    grad.addColorStop(1.0, '#3a5d6e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 512, 512);

    // Subtle cardstock stipple across sky
    ctx.fillStyle = 'rgba(255,248,230,0.035)';
    for (let i = 0; i < 1200; i++) {
      ctx.fillRect((i * 73) % 512, (i * 197) % 512, 2, 2);
    }
    const skyTex = new THREE.CanvasTexture(skyCanvas);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(22, 24, 16),
      new THREE.MeshBasicMaterial({ map: skyTex, side: THREE.BackSide, fog: false }),
    );
    this.scene.add(skyDome);

    // Layered paper crescent moon hanging in the upper-left twilight sky!
    const moonGroup = new THREE.Group();
    moonGroup.position.set(-1.75, 2.95, -5.0);
    moonGroup.rotation.z = 0.22;

    const moonShape = new THREE.Shape();
    moonShape.moveTo(0.18, 0.44);
    moonShape.bezierCurveTo(-0.34, 0.42, -0.52, 0.08, -0.44, -0.22);
    moonShape.bezierCurveTo(-0.36, -0.52, 0.04, -0.56, 0.34, -0.32);
    moonShape.bezierCurveTo(0.05, -0.34, -0.16, -0.16, -0.16, 0.08);
    moonShape.bezierCurveTo(-0.16, 0.28, -0.02, 0.4, 0.18, 0.44);
    const moonGeo = new THREE.ExtrudeGeometry(moonShape, { depth: 0.05, bevelEnabled: false });
    const moonMat = new THREE.MeshStandardMaterial({
      color: '#f8e6b8',
      emissive: '#e9c87a',
      emissiveIntensity: 0.55,
      roughness: 0.85,
      fog: false,
    });
    const moonMesh = new THREE.Mesh(moonGeo, moonMat);
    moonGroup.add(moonMesh);

    // Delicate puppet-theatre string suspending the moon from the rafters!
    const stringMat = new THREE.MeshBasicMaterial({ color: '#8ca5ba', transparent: true, opacity: 0.35, fog: false });
    const moonString = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 3.2, 4), stringMat);
    moonString.position.set(0.02, 2.0, 0);
    moonGroup.add(moonString);
    this.scene.add(moonGroup);

    // Hanging cut-paper stars on fine strings
    const starShape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 0.11 : 0.048;
      const a = (i * Math.PI) / 5 - Math.PI / 2;
      if (i === 0) starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
      else starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    starShape.closePath();
    const starGeo = new THREE.ShapeGeometry(starShape);
    const starMat = new THREE.MeshBasicMaterial({
      color: '#f7e5b0',
      side: THREE.DoubleSide,
      fog: false,
    });

    this.stars = [];
    const starCoords = [
      [-1.35, 2.95, -5.2, 1.0],
      [-0.15, 3.25, -5.4, 0.85],
      [1.2, 2.85, -4.9, 1.15],
      [2.25, 2.55, -4.6, 0.9],
      [2.85, 3.1, -5.2, 0.8],
      [-3.05, 2.25, -4.8, 0.85],
      [0.55, 2.45, -5.1, 0.75],
    ];
    for (const [x, y, z, s] of starCoords) {
      const sg = new THREE.Group();
      sg.position.set(x, y, z);
      const sm = new THREE.Mesh(starGeo, starMat);
      sm.scale.setScalar(s);
      sg.add(sm);
      const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.003, 2.8, 4), stringMat);
      wire.position.y = 1.45;
      sg.add(wire);
      this.scene.add(sg);
      this.stars.push(sg);
    }
  }

  _buildSnowGroundAndPines() {
    const snowTex = createSnowTextures(505);
    const snowMat = new THREE.MeshPhysicalMaterial({
      map: snowTex.map,
      bumpMap: snowTex.bumpMap,
      bumpScale: 0.025,
      roughness: 0.88,
      sheen: 0.45,
      sheenRoughness: 0.85,
      sheenColor: new THREE.Color('#d6ebff'),
    });

    // Main snowy clearing stage floor
    const floor = new THREE.Mesh(new THREE.CircleGeometry(10, 36), snowMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Sculpted snowbank mounds framing the clearing and cozy foreground edge (lying in snow!)
    const moundGeo = new THREE.SphereGeometry(1, 22, 14);
    const mounds = [
      [0, -0.42, 1.85, 1.8, 0.56, 0.95], // Foreground snow lip near player's collar
      [-1.55, -0.25, 1.1, 1.45, 0.65, 1.25],
      [1.55, -0.25, 1.1, 1.45, 0.65, 1.25],
      [-2.1, -0.1, -1.6, 2.2, 0.95, 1.6],
      [2.1, -0.1, -1.7, 2.2, 0.95, 1.6],
      [0, -0.2, -3.4, 3.6, 1.15, 1.8],
    ];
    for (const [x, y, z, sx, sy, sz] of mounds) {
      const m = new THREE.Mesh(moundGeo, snowMat);
      m.position.set(x, y, z);
      m.scale.set(sx, sy, sz);
      m.receiveShadow = true;
      this.scene.add(m);
    }

    // Layered hand-cut cardboard pine trees with snow-frosted tiers!
    const darkPineTex = createCardstockTextures('#1c3a40', '#102428', '#2c535b', 611);
    const midPineTex = createCardstockTextures('#264c4d', '#183335', '#3b6d6e', 623);
    const trunkTex = createCardstockTextures('#4a3122', '#311f14', '#6b4935', 631);

    const darkPineMat = new THREE.MeshStandardMaterial({
      map: darkPineTex.map,
      bumpMap: darkPineTex.bumpMap,
      bumpScale: 0.015,
      roughness: 0.9,
    });
    const midPineMat = new THREE.MeshStandardMaterial({
      map: midPineTex.map,
      bumpMap: midPineTex.bumpMap,
      bumpScale: 0.015,
      roughness: 0.88,
    });
    const trunkMat = new THREE.MeshStandardMaterial({ map: trunkTex.map, roughness: 0.92 });

    const treeSpecs = [
      // Mid-ground pines framing the bear's theatre clearing
      [-2.15, 0, -1.15, 1.05, 0.25, midPineMat],
      [2.2, 0, -1.05, 1.02, -0.28, midPineMat],
      [-1.55, 0, -2.55, 1.25, 0.14, darkPineMat],
      [1.65, 0, -2.65, 1.22, -0.18, darkPineMat],
      [-2.95, 0, -2.2, 1.35, 0.32, darkPineMat],
      [2.95, 0, -2.1, 1.32, -0.32, darkPineMat],
      [-0.45, 0, -3.7, 1.4, 0.05, darkPineMat],
      [0.65, 0, -3.55, 1.3, -0.08, darkPineMat],
      // Close side silhouettes for depth
      [-2.35, 0, 0.55, 0.88, 0.45, midPineMat],
      [2.35, 0, 0.55, 0.88, -0.45, midPineMat],
    ];

    for (const [x, y, z, scale, rotY, mat] of treeSpecs) {
      const tree = this._makePaperPine(mat, snowMat, trunkMat);
      tree.position.set(x, y, z);
      tree.scale.setScalar(scale);
      tree.rotation.y = rotY;
      this.scene.add(tree);
    }

    // Small warm paper-cut fallen log & pine cone detail in clearing
    const log = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 1.05, 12), trunkMat);
    log.rotation.set(0.08, 0.4, Math.PI / 2 - 0.06);
    log.position.set(1.22, 0.12, 0.45);
    log.castShadow = true;
    log.receiveShadow = true;
    this.scene.add(log);
  }

  _makePaperPine(pineMat, snowMat, trunkMat) {
    const group = new THREE.Group();

    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 0.72, 8), trunkMat);
    trunk.position.y = 0.36;
    trunk.castShadow = true;
    group.add(trunk);

    // 4 stacked faceted cut-paper cones with crisp snow-cap trim
    const tiers = [
      { y: 1.05, r: 0.76, h: 1.05 },
      { y: 1.72, r: 0.62, h: 0.94 },
      { y: 2.32, r: 0.48, h: 0.84 },
      { y: 2.86, r: 0.33, h: 0.72 },
    ];
    for (const t of tiers) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(t.r, t.h, 7), pineMat);
      cone.position.y = t.y;
      cone.castShadow = true;
      cone.receiveShadow = true;
      group.add(cone);

      const snowCap = new THREE.Mesh(new THREE.ConeGeometry(t.r * 0.64, t.h * 0.45, 7), snowMat);
      snowCap.position.y = t.y + t.h * 0.285;
      snowCap.receiveShadow = true;
      group.add(snowCap);
    }
    return group;
  }

  _buildTheatreFrame() {
    // Subtle warm walnut proscenium wings & velvet curtain corners at the far edges of stage
    const woodTex = createWoodTexture(606);
    const woodMat = new THREE.MeshStandardMaterial({ map: woodTex, roughness: 0.78 });
    const curtainMat = new THREE.MeshPhysicalMaterial({
      color: '#5a1e22',
      roughness: 0.9,
      sheen: 0.9,
      sheenRoughness: 0.65,
      sheenColor: new THREE.Color('#a4484d'),
    });

    const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.28, 4.4, 0.28), woodMat);
    leftPost.position.set(-2.55, 2.0, 1.15);
    const rightPost = leftPost.clone();
    rightPost.position.x = 2.55;
    this.scene.add(leftPost, rightPost);

    // Draped velvet curtain swags on left & right wings
    for (const side of [-1, 1]) {
      for (let i = 0; i < 3; i++) {
        const fold = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.19, 3.8, 12), curtainMat);
        fold.position.set(side * (2.25 + i * 0.14), 2.1, 1.05 - i * 0.08);
        fold.rotation.z = side * 0.06;
        this.scene.add(fold);
      }
    }
  }

  _buildSnowflakes() {
    const flakeTex = createSnowflakeTexture();
    const count = 130;
    const positions = new Float32Array(count * 3);
    this.flakeSpeeds = new Float32Array(count);
    this.flakeOffsets = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 9.5;
      positions[i * 3 + 1] = 0.4 + Math.random() * 5.2;
      positions[i * 3 + 2] = -3.8 + Math.random() * 6.0;
      this.flakeSpeeds[i] = 0.28 + Math.random() * 0.36;
      this.flakeOffsets[i] = Math.random() * Math.PI * 2;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      map: flakeTex,
      size: 0.13,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });
    this.snowPoints = new THREE.Points(geo, mat);
    this.scene.add(this.snowPoints);
  }

  _buildBreathSteam() {
    // Pool of soft cotton breath-steam sprites rising from the player's mouth into the cold air!
    const steamTex = createSteamTexture();
    this.steamPool = [];
    for (let i = 0; i < 24; i++) {
      const mat = new THREE.SpriteMaterial({
        map: steamTex,
        color: '#eef7ff',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.steamPool.push({
        sprite,
        age: 0,
        life: 1.5,
        vx: 0,
        vy: 0,
        vz: 0,
        baseScale: 0.4,
        active: false,
      });
    }
  }

  spawnBreathSteam(intensity = 1.0) {
    const burst = intensity > 0.7 ? 3 : 2;
    let spawned = 0;
    for (const p of this.steamPool) {
      if (p.active) continue;
      p.active = true;
      p.age = 0;
      p.life = 0.92 + Math.random() * 0.28;
      p.baseScale = (0.21 + Math.random() * 0.11) * (0.85 + intensity * 0.3);
      // Keep breath cloud LOW and in front of the player, drifting softly outward to the sides
      // so it stays along the lower snow foreground and NEVER covers the bear's face!
      const sideDir = Math.random() > 0.5 ? 1 : -1;
      p.vx = sideDir * (0.34 + Math.random() * 0.28);
      p.vy = 0.14 + Math.random() * 0.08;
      p.vz = -0.22 - Math.random() * 0.12;
      p.sprite.position.set(
        (Math.random() - 0.5) * 0.28,
        0.44 + Math.random() * 0.06,
        2.62 + Math.random() * 0.1,
      );
      p.sprite.scale.setScalar(p.baseScale * 0.5);
      p.sprite.material.opacity = 0.36 * intensity;
      p.sprite.visible = true;
      spawned += 1;
      if (spawned >= burst) break;
    }
  }

  resize(width, height) {
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  update(dtSec, snapshot) {
    const dt = Math.min(Math.max(dtSec, 0.001), 0.1);
    this.time += dt;

    // 1. Update Bear Puppet
    this.bear.update(dt, snapshot);

    // 2. Dynamic hero framing: always keep the bear's expressive face cleanly framed below the top banner!
    const phase = snapshot?.phase ?? ROUND_PHASES.APPROACH;
    const isSniff = phase === ROUND_PHASES.SNIFF_1 || phase === ROUND_PHASES.SNIFF_2;
    const isSniffWarn = phase === ROUND_PHASES.SNIFF_1_WARN || phase === ROUND_PHASES.SNIFF_2_WARN;
    const isOffended =
      phase === ROUND_PHASES.FAIL_OFFENDED ||
      (phase === ROUND_PHASES.RESULT && snapshot?.outcome === 'failed');
    const isChest = phase === ROUND_PHASES.CHEST_LISTEN || phase === ROUND_PHASES.CHEST_LISTEN_WARN;
    const isVictory =
      phase === ROUND_PHASES.VICTORY_DEPART ||
      (phase === ROUND_PHASES.RESULT && snapshot?.outcome === 'passed');

    const headWorld = this.bear.getHeadWorldPosition(this._headTarget);

    let targetCamY = 0.58;
    let targetCamZ = 3.45;
    let targetLookX = headWorld.x * 0.65;
    let targetLookY = headWorld.y - 0.02;
    let targetLookZ = headWorld.z;

    if (isSniff) {
      // Dramatic face close-up: nose, whiskers, big squinting button eyes, and furrowed brows fill center frame!
      targetCamY = 0.92;
      targetCamZ = 3.12;
      targetLookX = headWorld.x * 0.85;
      targetLookY = headWorld.y + 0.07;
    } else if (isSniffWarn) {
      targetCamY = 0.78;
      targetCamZ = 3.25;
      targetLookY = headWorld.y + 0.06;
    } else if (isChest) {
      // Frame the sideways ear-on-chest face & suspicious sidelong eyes clearly!
      targetCamY = 0.72;
      targetCamZ = 3.28;
      targetLookX = headWorld.x * 0.8;
      targetLookY = headWorld.y + 0.05;
    } else if (isOffended) {
      // Wide comedic shot showing the ENTIRE seated bear: ears, cocked eyebrow, crossed arms, AND hind paws!
      targetCamY = 0.78;
      targetCamZ = 3.68;
      targetLookX = 0;
      targetLookY = phase === ROUND_PHASES.RESULT ? 0.96 : 1.12;
      targetLookZ = 0.1;
    } else if (isVictory) {
      targetCamY = 0.62;
      targetCamZ = 3.45;
      targetLookX = 0.25;
      targetLookY = 1.48;
      targetLookZ = -0.6;
    } else {
      // Approach / Breathe Pause / Consent / Start Check: full puppet + pines + hanging moon/stars!
      targetCamY = 0.58;
      targetCamZ = 3.48;
      targetLookX = headWorld.x * 0.4;
      targetLookY = Math.max(1.38, headWorld.y - 0.12);
      targetLookZ = headWorld.z;
    }

    // Tiny breathing chest rise/fall camera feel when breathing normally
    const breathTrace = snapshot?.signal?.breath?.traceValue ?? 0;
    const holding = Boolean(snapshot?.signal?.breath?.holding);
    const chestMicroMove = holding ? 0 : breathTrace * 0.012;

    const camSmooth = 1 - Math.exp(-5.5 * dt);
    this.camera.position.x += (0 - this.camera.position.x) * camSmooth;
    this.camera.position.y += (targetCamY + chestMicroMove - this.camera.position.y) * camSmooth;
    this.camera.position.z += (targetCamZ - this.camera.position.z) * camSmooth;

    this.baseLookTarget.x += (targetLookX - this.baseLookTarget.x) * camSmooth;
    this.baseLookTarget.y += (targetLookY - this.baseLookTarget.y) * camSmooth;
    this.baseLookTarget.z += (targetLookZ - this.baseLookTarget.z) * camSmooth;
    this.camera.lookAt(this.baseLookTarget);

    // 3. Cold-air breath steam when exhaling (kept low in front of player; quiet on offended/result cards)
    this.steamCooldown = Math.max(0, this.steamCooldown - dt);
    const exhaling = Boolean(snapshot?.signal?.breath?.exhaling);
    const breathActivity = snapshot?.signal?.breath?.activity ?? 0;
    const allowSteam = !isOffended && phase !== ROUND_PHASES.CONSENT && phase !== ROUND_PHASES.RESULT;
    if (allowSteam && exhaling && breathActivity > 0.3 && this.steamCooldown <= 0) {
      this.spawnBreathSteam(Math.min(1, 0.5 + breathActivity * 0.5));
      this.steamCooldown = 0.24;
    }

    for (const p of this.steamPool) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        p.sprite.visible = false;
        continue;
      }
      const u = p.age / p.life;
      p.sprite.position.x += p.vx * dt + Math.sin(this.time * 2.2 + u * 4) * 0.08 * dt;
      p.sprite.position.y = Math.min(0.68, p.sprite.position.y + p.vy * dt);
      p.sprite.position.z += p.vz * dt;
      const scale = p.baseScale * (0.5 + u * 1.15);
      p.sprite.scale.setScalar(scale);
      const fadeIn = Math.min(1, u * 5);
      const fadeOut = 1 - Math.pow(u, 1.45);
      p.sprite.material.opacity = fadeIn * fadeOut * 0.34;
    }

    // 4. Gentle hanging paper stars sway
    for (let i = 0; i < this.stars.length; i++) {
      this.stars[i].rotation.y = Math.sin(this.time * 0.7 + i * 1.3) * 0.28;
    }

    // 5. Drifting paper snowflakes
    const pos = this.snowPoints.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let y = pos.getY(i) - this.flakeSpeeds[i] * dt;
      let x = pos.getX(i) + Math.sin(this.time * 0.9 + this.flakeOffsets[i]) * 0.14 * dt;
      if (y < 0.05) {
        y = 5.4;
        x = (Math.random() - 0.5) * 9.5;
      }
      pos.setXY(i, x, y);
    }
    pos.needsUpdate = true;

    // 6. Subtle warm heartbeat glow on face fill during CHEST_LISTEN
    const bpm = snapshot && isPulseReadingValid(snapshot) ? snapshot.signal.pulse.bpm : 0;
    const beatPhase = (this.time * (bpm / 60)) % 1;
    if (!bpm) this.heartbeatGlow = 0;
    else if (beatPhase < this.lastBeatPhase) {
      this.heartbeatGlow = 1.0;
    }
    this.lastBeatPhase = beatPhase;
    this.heartbeatGlow = Math.max(0, this.heartbeatGlow - dt * 5.0);

    const pulseLift = isChest ? this.heartbeatGlow * 0.65 : 0;
    this.faceFill.intensity = 1.35 + pulseLift;

    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.renderer.dispose();
  }
}
