/**
 * Handcrafted felt-and-paper Bear Puppet for Play Dead.
 *
 * Built with storybook puppet proportions, fuzzy wool-felt physical materials
 * (sheen + fiber bump), stitched cream belly & muzzle, glossy button eyes with
 * articulated eyelids & independent eyebrows, twitching wire whiskers, a woven
 * wool tartan scarf, a cut-paper pine sprig tucked behind one ear, and full
 * expressive animations — including the offended sitting-and-staring fail pose.
 */

import * as THREE from 'three';
import {
  createBearEyeTexture,
  createCardstockTextures,
  createFeltTextures,
  createScarfTexture,
  createStitchedPatchTexture,
} from './textures.mjs';
import { ROUND_PHASES, isPulseReadingValid } from '../game/bear-round.mjs';

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function damp(current, target, lambda, dt) {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export class BearPuppet {
  constructor() {
    this.root = new THREE.Group();
    this.root.name = 'BearPuppetRoot';
    this.root.scale.setScalar(0.76);
    this._headWorldPos = new THREE.Vector3();

    // Procedural handmade felt & wool materials
    const mainFur = createFeltTextures('#7c4c2c', '#533019', '#a66b43', 101, [2, 2]);
    const darkFur = createFeltTextures('#4b2b18', '#2f190d', '#6e4226', 109, [2, 2]);
    const creamFelt = createFeltTextures('#ead7b8', '#c8b18c', '#f8ebd6', 117, [2, 2]);
    const bellyPatch = createStitchedPatchTexture('#ebd9bc', '#7b5034', 129);
    const blushFelt = createFeltTextures('#ba7567', '#8f5247', '#d8988b', 141, [1, 1]);
    const scarfTex = createScarfTexture(155);
    const pineCard = createCardstockTextures('#2d5a48', '#1d3c30', '#487d67', 167, [1, 1]);
    const eyeTex = createBearEyeTexture();

    this.materials = {
      fur: new THREE.MeshPhysicalMaterial({
        map: mainFur.map,
        bumpMap: mainFur.bumpMap,
        bumpScale: 0.028,
        roughness: 0.92,
        metalness: 0.0,
        sheen: 0.88,
        sheenRoughness: 0.72,
        sheenColor: new THREE.Color('#cfa074'),
      }),
      darkFur: new THREE.MeshPhysicalMaterial({
        map: darkFur.map,
        bumpMap: darkFur.bumpMap,
        bumpScale: 0.024,
        roughness: 0.88,
        sheen: 0.78,
        sheenRoughness: 0.72,
        sheenColor: new THREE.Color('#a8714e'),
      }),
      cream: new THREE.MeshPhysicalMaterial({
        map: creamFelt.map,
        bumpMap: creamFelt.bumpMap,
        bumpScale: 0.022,
        roughness: 0.93,
        sheen: 0.82,
        sheenRoughness: 0.78,
        sheenColor: new THREE.Color('#fff5e6'),
      }),
      belly: new THREE.MeshPhysicalMaterial({
        map: bellyPatch.map,
        bumpMap: bellyPatch.bumpMap,
        bumpScale: 0.024,
        roughness: 0.93,
        sheen: 0.85,
        sheenRoughness: 0.78,
        sheenColor: new THREE.Color('#fff4e4'),
      }),
      blush: new THREE.MeshPhysicalMaterial({
        map: blushFelt.map,
        bumpMap: blushFelt.bumpMap,
        bumpScale: 0.018,
        roughness: 0.92,
        sheen: 0.65,
        sheenRoughness: 0.8,
        sheenColor: new THREE.Color('#e6b0a4'),
      }),
      nose: new THREE.MeshPhysicalMaterial({
        color: '#1b120f',
        roughness: 0.16,
        metalness: 0.05,
        clearcoat: 0.92,
        clearcoatRoughness: 0.14,
      }),
      eye: new THREE.MeshPhysicalMaterial({
        map: eyeTex,
        roughness: 0.06,
        metalness: 0.02,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
      }),
      claw: new THREE.MeshStandardMaterial({
        color: '#d9c5a3',
        roughness: 0.55,
      }),
      thread: new THREE.MeshStandardMaterial({
        color: '#251711',
        roughness: 0.85,
      }),
      mouthInterior: new THREE.MeshStandardMaterial({
        color: '#5a2626',
        roughness: 0.9,
      }),
      scarf: new THREE.MeshPhysicalMaterial({
        map: scarfTex,
        bumpMap: mainFur.bumpMap,
        bumpScale: 0.02,
        roughness: 0.94,
        sheen: 0.75,
        sheenRoughness: 0.8,
        sheenColor: new THREE.Color('#d87466'),
      }),
      pine: new THREE.MeshStandardMaterial({
        map: pineCard.map,
        bumpMap: pineCard.bumpMap,
        bumpScale: 0.012,
        roughness: 0.86,
        side: THREE.DoubleSide,
      }),
    };

    this._buildRig();

    // Runtime animation state
    this.time = 0;
    this.blinkTimer = 2.6;
    this.blinkAmount = 0;
    this.heartbeatPulse = 0;
    this.lastBeatPhase = 0;
    this.sniffPulse = 0;
  }

  _shadow(mesh) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }

  _buildRig() {
    // Pelvis / Hips pivot (allows standing, leaning forward, and plopping down sitting!)
    this.pelvis = new THREE.Group();
    this.pelvis.position.set(0, 0.86, 0);
    this.root.add(this.pelvis);

    // Lower haunch (rounded plush felt base)
    const hipsMesh = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.56, 28, 22), this.materials.fur));
    hipsMesh.scale.set(1.06, 0.92, 0.95);
    this.pelvis.add(hipsMesh);

    // Cute plump felt pom-pom tail on the back
    this.tail = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 14), this.materials.fur));
    this.tail.position.set(0, -0.04, -0.53);
    this.pelvis.add(this.tail);

    // Legs (built so sitting offended thrusts both padded hind paws forward comically!)
    this.leftLeg = this._buildLeg(-1);
    this.rightLeg = this._buildLeg(1);
    this.pelvis.add(this.leftLeg, this.rightLeg);

    // Torso pivot
    this.torso = new THREE.Group();
    this.torso.position.set(0, 0.28, 0.02);
    this.pelvis.add(this.torso);

    // Upper chest & pear-shaped plush body
    const chestMesh = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.52, 28, 22), this.materials.fur));
    chestMesh.scale.set(1.04, 1.15, 0.92);
    chestMesh.position.set(0, 0.34, 0);
    this.torso.add(chestMesh);

    // Broad warm felt shoulder bolster
    const shoulderBolster = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.42, 22, 16), this.materials.fur));
    shoulderBolster.scale.set(1.32, 0.72, 0.85);
    shoulderBolster.position.set(0, 0.66, -0.02);
    this.torso.add(shoulderBolster);

    // Hand-stitched cream belly patch
    const bellyMesh = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.39, 24, 18), this.materials.belly));
    bellyMesh.scale.set(0.92, 1.18, 0.48);
    bellyMesh.position.set(0, 0.25, 0.33);
    this.torso.add(bellyMesh);

    // Woven wool tartan scarf seated cleanly around neck with curved tails draped OUTSIDE the chest!
    this.scarfGroup = new THREE.Group();
    this.scarfGroup.position.set(0, 0.9, 0.06);
    this.torso.add(this.scarfGroup);

    const scarfRing = this._shadow(new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.092, 16, 32), this.materials.scarf));
    scarfRing.rotation.x = Math.PI / 2 + 0.18;
    scarfRing.scale.set(1.06, 1.04, 0.92);
    this.scarfGroup.add(scarfRing);

    const scarfKnot = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 12), this.materials.scarf));
    scarfKnot.position.set(0.17, -0.05, 0.42);
    scarfKnot.scale.set(1.12, 0.9, 0.85);
    this.scarfGroup.add(scarfKnot);

    // Curved draped ribbons shaped along the outer chest contour so scarf NEVER clips into belly!
    this.scarfTailA = new THREE.Group();
    this.scarfTailA.position.set(0.19, -0.08, 0.44);
    const tailShapeA = new THREE.Shape();
    tailShapeA.moveTo(0, 0);
    tailShapeA.quadraticCurveTo(0.11, -0.14, 0.13, -0.34);
    tailShapeA.lineTo(0.095, -0.34);
    tailShapeA.quadraticCurveTo(0.075, -0.14, -0.032, 0);
    tailShapeA.closePath();
    const tailGeoA = new THREE.ExtrudeGeometry(tailShapeA, { depth: 0.12, bevelEnabled: false });
    tailGeoA.translate(0, 0, -0.06);
    const tailMeshA = this._shadow(new THREE.Mesh(tailGeoA, this.materials.scarf));
    // Rotate so curve bows forward along +Z (over belly) while width spans X
    tailMeshA.rotation.y = -Math.PI / 2;
    tailMeshA.rotation.z = 0.16;
    this.scarfTailA.add(tailMeshA);
    this.scarfGroup.add(this.scarfTailA);

    this.scarfTailB = new THREE.Group();
    this.scarfTailB.position.set(0.11, -0.09, 0.43);
    const tailShapeB = new THREE.Shape();
    tailShapeB.moveTo(0, 0);
    tailShapeB.quadraticCurveTo(0.1, -0.11, 0.11, -0.25);
    tailShapeB.lineTo(0.08, -0.25);
    tailShapeB.quadraticCurveTo(0.07, -0.11, -0.03, 0);
    tailShapeB.closePath();
    const tailGeoB = new THREE.ExtrudeGeometry(tailShapeB, { depth: 0.095, bevelEnabled: false });
    tailGeoB.translate(0, 0, -0.0475);
    const tailMeshB = this._shadow(new THREE.Mesh(tailGeoB, this.materials.scarf));
    tailMeshB.rotation.y = -Math.PI / 2;
    tailMeshB.rotation.z = -0.14;
    this.scarfTailB.add(tailMeshB);
    this.scarfGroup.add(this.scarfTailB);

    // Arms (articulated shoulder + elbow + padded felt paws!)
    this.leftArm = this._buildArm(-1);
    this.rightArm = this._buildArm(1);
    this.torso.add(this.leftArm.shoulder, this.rightArm.shoulder);

    // Neck & Expressive Hero Head (storybook puppet scale so face is the star!)
    this.neck = new THREE.Group();
    this.neck.position.set(0, 0.9, 0.07);
    this.torso.add(this.neck);

    this.head = new THREE.Group();
    this.head.scale.setScalar(1.18);
    this.neck.add(this.head);

    this._buildHead();
  }

  getHeadWorldPosition(out = this._headWorldPos) {
    this.head.updateWorldMatrix(true, false);
    out.set(0, 0.26, 0.24).applyMatrix4(this.head.matrixWorld);
    return out;
  }

  _buildLeg(side) {
    const leg = new THREE.Group();
    leg.position.set(side * 0.3, -0.26, 0.06);

    const thigh = this._shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.26, 10, 18), this.materials.fur));
    thigh.position.set(0, -0.16, 0);
    leg.add(thigh);

    // Big plush oval bear foot with cream stitched heel & 4 toe pads
    const foot = new THREE.Group();
    foot.position.set(0, -0.44, 0.12);
    leg.add(foot);

    const pawBody = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.21, 18, 14), this.materials.fur));
    pawBody.scale.set(0.95, 0.62, 1.32);
    foot.add(pawBody);

    // Sole pad (visible when sitting offended with hind legs stuck straight out!)
    const heelPad = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 12), this.materials.cream);
    heelPad.scale.set(1.0, 0.28, 1.15);
    heelPad.position.set(0, -0.11, -0.02);
    foot.add(heelPad);

    for (let i = 0; i < 4; i++) {
      const tx = (i - 1.5) * 0.068;
      const tz = 0.14 - Math.abs(i - 1.5) * 0.025;
      const toePad = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 8), this.materials.cream);
      toePad.scale.set(0.9, 0.35, 1.0);
      toePad.position.set(tx, -0.1, tz);
      foot.add(toePad);

      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.022, 0.07, 8), this.materials.claw);
      claw.rotation.x = Math.PI * 0.45;
      claw.position.set(tx, -0.03, 0.27 - Math.abs(i - 1.5) * 0.02);
      foot.add(claw);
    }

    return leg;
  }

  _buildArm(side) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.52, 0.68, 0.05);

    const upperArm = this._shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.165, 0.3, 10, 18), this.materials.fur));
    upperArm.position.set(0, -0.2, 0);
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.4, 0.02);
    shoulder.add(elbow);

    const foreArm = this._shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.15, 0.26, 10, 18), this.materials.fur));
    foreArm.position.set(0, -0.18, 0.03);
    elbow.add(foreArm);

    const paw = new THREE.Group();
    paw.position.set(0, -0.37, 0.07);
    elbow.add(paw);

    const pawMesh = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.17, 18, 14), this.materials.fur));
    pawMesh.scale.set(0.95, 0.72, 1.12);
    paw.add(pawMesh);

    const palmPad = new THREE.Mesh(new THREE.SphereGeometry(0.095, 12, 10), this.materials.cream);
    palmPad.scale.set(1.0, 0.35, 0.95);
    palmPad.position.set(0, -0.09, 0.03);
    paw.add(palmPad);

    for (let i = 0; i < 4; i++) {
      const cx = (i - 1.5) * 0.055;
      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.06, 8), this.materials.claw);
      claw.rotation.x = Math.PI * 0.55;
      claw.position.set(cx, -0.04, 0.18 - Math.abs(i - 1.5) * 0.018);
      paw.add(claw);
    }

    return { shoulder, elbow, paw };
  }

  _buildHead() {
    // Sculpted cranium (warm pear-headed puppet shape, not a plain ball!)
    const cranium = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.41, 30, 24), this.materials.fur));
    cranium.scale.set(1.08, 0.98, 1.02);
    cranium.position.set(0, 0.24, 0.02);
    this.head.add(cranium);

    // Plump fuzzy cheek puffs (gives unmistakable storybook teddy/grizzly warmth!)
    const cheekGeo = new THREE.SphereGeometry(0.24, 20, 16);
    const leftCheek = this._shadow(new THREE.Mesh(cheekGeo, this.materials.fur));
    leftCheek.scale.set(1.12, 0.88, 0.92);
    leftCheek.position.set(-0.27, 0.11, 0.18);
    const rightCheek = leftCheek.clone();
    rightCheek.position.x = 0.27;
    this.head.add(leftCheek, rightCheek);

    // Subtle rosy wool blush dots under cheeks
    const blushGeo = new THREE.SphereGeometry(0.078, 14, 12);
    const leftBlush = new THREE.Mesh(blushGeo, this.materials.blush);
    leftBlush.scale.set(1.2, 0.72, 0.4);
    leftBlush.position.set(-0.31, 0.13, 0.34);
    const rightBlush = leftBlush.clone();
    rightBlush.position.x = 0.31;
    this.head.add(leftBlush, rightBlush);

    // Protruding sculpted cream-felt snout (twitches during close-up sniffs!)
    this.snoutGroup = new THREE.Group();
    this.snoutGroup.position.set(0, 0.13, 0.34);
    this.head.add(this.snoutGroup);

    const upperMuzzle = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.215, 24, 18), this.materials.cream));
    upperMuzzle.scale.set(1.14, 0.82, 1.08);
    upperMuzzle.position.set(0, 0.02, 0.06);
    this.snoutGroup.add(upperMuzzle);

    // Bridge of nose blending warm brown into cream muzzle
    const noseBridge = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.14, 18, 14), this.materials.fur));
    noseBridge.scale.set(0.86, 0.7, 1.2);
    noseBridge.position.set(0, 0.13, 0.01);
    this.snoutGroup.add(noseBridge);

    // Oversized glossy wet-black bear nose (the centerpiece of the close-up!)
    this.noseGroup = new THREE.Group();
    this.noseGroup.position.set(0, 0.085, 0.27);
    this.snoutGroup.add(this.noseGroup);

    const noseMain = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.105, 22, 16), this.materials.nose));
    noseMain.scale.set(1.28, 0.88, 0.82);
    this.noseGroup.add(noseMain);

    const noseBottom = new THREE.Mesh(new THREE.SphereGeometry(0.068, 16, 12), this.materials.nose);
    noseBottom.scale.set(0.95, 0.82, 0.85);
    noseBottom.position.set(0, -0.048, -0.01);
    this.noseGroup.add(noseBottom);

    // Subtle nostril dimples
    const nostrilGeo = new THREE.SphereGeometry(0.023, 10, 8);
    const nostrilMat = new THREE.MeshStandardMaterial({ color: '#090605', roughness: 0.9 });
    const leftNostril = new THREE.Mesh(nostrilGeo, nostrilMat);
    leftNostril.position.set(-0.052, -0.015, 0.072);
    const rightNostril = leftNostril.clone();
    rightNostril.position.x = 0.052;
    this.noseGroup.add(leftNostril, rightNostril);

    // Stitched philtrum thread down center of muzzle
    const philtrum = new THREE.Mesh(new THREE.CapsuleGeometry(0.0085, 0.075, 4, 8), this.materials.thread);
    philtrum.position.set(0, -0.02, 0.265);
    this.snoutGroup.add(philtrum);

    // Articulated lower jaw & stitched expressive mouth
    this.jaw = new THREE.Group();
    this.jaw.position.set(0, -0.065, 0.05);
    this.snoutGroup.add(this.jaw);

    const chinMesh = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.155, 18, 14), this.materials.cream));
    chinMesh.scale.set(1.08, 0.56, 1.05);
    chinMesh.position.set(0, -0.02, 0.04);
    this.jaw.add(chinMesh);

    const mouthInner = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 10), this.materials.mouthInterior);
    mouthInner.scale.set(1.0, 0.35, 0.85);
    mouthInner.position.set(0, 0.01, 0.06);
    this.jaw.add(mouthInner);

    // Hand-stitched left/right curved bear lips (smooth embroidery curve: warm calm smile -> offended frown!)
    const leftLipCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.038, 0.228),
      new THREE.Vector3(-0.048, 0.015, 0.222),
      new THREE.Vector3(-0.102, 0.032, 0.19),
    ]);
    const rightLipCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.038, 0.228),
      new THREE.Vector3(0.048, 0.015, 0.222),
      new THREE.Vector3(0.102, 0.032, 0.19),
    ]);
    this.mouthLeft = new THREE.Mesh(new THREE.TubeGeometry(leftLipCurve, 12, 0.0115, 8, false), this.materials.thread);
    this.mouthRight = new THREE.Mesh(new THREE.TubeGeometry(rightLipCurve, 12, 0.0115, 8, false), this.materials.thread);
    this.jaw.add(this.mouthLeft, this.mouthRight);

    // Offended flat/downturned stitched pout (swaps smoothly in FAIL_OFFENDED!)
    const poutCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.1, 0.004, 0.198),
      new THREE.Vector3(-0.04, 0.028, 0.23),
      new THREE.Vector3(0.04, 0.028, 0.23),
      new THREE.Vector3(0.1, 0.004, 0.198),
    ]);
    this.mouthPoutMesh = new THREE.Mesh(new THREE.TubeGeometry(poutCurve, 16, 0.0125, 8, false), this.materials.thread);
    this.mouthPoutMesh.visible = false;
    this.jaw.add(this.mouthPoutMesh);

    // Fine wire whiskers (3 per cheek) that twitch independently on sniff!
    this.whiskers = [];
    for (const side of [-1, 1]) {
      const group = new THREE.Group();
      group.position.set(side * 0.175, 0.015, 0.19);
      this.snoutGroup.add(group);
      for (let i = 0; i < 3; i++) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.003, 0.0018, 0.24, 6), this.materials.thread);
        w.rotation.z = side * (Math.PI / 2 - 0.18 + i * 0.17);
        w.rotation.y = side * (-0.18 + i * 0.08);
        w.position.set(side * 0.11, (1 - i) * 0.026, -i * 0.012);
        group.add(w);
      }
      this.whiskers.push({ side, group });
    }

    // BIG EXPRESSIVE GLASS-BUTTON EYES with cream felt sockets & articulated eyelids
    this.leftEye = this._buildEye(-1);
    this.rightEye = this._buildEye(1);
    this.head.add(this.leftEye.group, this.rightEye.group);

    // Articulated sculpted felt eyebrows (critical for sniff squint & offended cocked brow!)
    this.leftBrow = this._buildEyebrow(-1);
    this.rightBrow = this._buildEyebrow(1);
    this.head.add(this.leftBrow, this.rightBrow);

    // Rounded cupped felt ears with rosy inner bowls
    this.leftEar = this._buildEar(-1, true); // Pine sprig tucked behind left ear!
    this.rightEar = this._buildEar(1, false);
    this.head.add(this.leftEar, this.rightEar);
  }

  _buildEye(side) {
    const group = new THREE.Group();
    group.position.set(side * 0.175, 0.315, 0.365);
    group.rotation.y = side * 0.18;

    // Subtle dark-fur eye recess tucked strictly INSIDE eyelid radius (no pale pieces sticking out!)
    const socketRecess = new THREE.Mesh(new THREE.SphereGeometry(0.078, 16, 12), this.materials.darkFur);
    socketRecess.scale.set(1.02, 1.0, 0.45);
    socketRecess.position.set(0, 0, -0.03);
    group.add(socketRecess);

    // Big glossy glass button eyeball
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.076, 20, 16), this.materials.eye);
    // Align canvas eye texture forward along +Z
    ball.rotation.y = -Math.PI / 2;
    group.add(ball);

    // Articulated upper felt eyelid dome (larger than eyeball & recess so zero seam leaks!)
    const upperLidPivot = new THREE.Group();
    const upperLid = this._shadow(
      new THREE.Mesh(
        new THREE.SphereGeometry(0.087, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.56),
        this.materials.fur,
      ),
    );
    upperLidPivot.add(upperLid);
    upperLidPivot.rotation.x = -0.96; // wide open baseline
    group.add(upperLidPivot);

    // Articulated lower felt eyelid dome (rises during squint / offended glare!)
    const lowerLidPivot = new THREE.Group();
    const lowerLid = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 16, 10, 0, Math.PI * 2, Math.PI * 0.46, Math.PI * 0.54),
      this.materials.fur,
    );
    lowerLidPivot.add(lowerLid);
    lowerLidPivot.rotation.x = 0.72;
    group.add(lowerLidPivot);

    return { group, ball, upperLidPivot, lowerLidPivot };
  }

  _buildEyebrow(side) {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.185, 0.445, 0.365);

    const brow = this._shadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.125, 8, 12), this.materials.darkFur));
    brow.rotation.z = Math.PI / 2;
    brow.scale.set(0.95, 1.0, 0.72);
    pivot.add(brow);
    return pivot;
  }

  _buildEar(side, withPineSprig) {
    const ear = new THREE.Group();
    ear.position.set(side * 0.35, 0.56, -0.02);
    ear.rotation.z = -side * 0.38;

    const outer = this._shadow(new THREE.Mesh(new THREE.SphereGeometry(0.155, 20, 14), this.materials.fur));
    outer.scale.set(1.05, 1.02, 0.52);
    ear.add(outer);

    const inner = new THREE.Mesh(new THREE.SphereGeometry(0.095, 16, 12), this.materials.blush);
    inner.scale.set(1.0, 1.0, 0.36);
    inner.position.set(0, -0.008, 0.052);
    ear.add(inner);

    if (withPineSprig) {
      // Charming cut-paper spruce sprig tucked behind the bear's left ear!
      const sprig = new THREE.Group();
      sprig.position.set(-0.08, 0.08, -0.03);
      sprig.rotation.set(0.2, 0.25, 0.48);

      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 0.24, 6), this.materials.darkFur);
      stem.position.y = 0.1;
      sprig.add(stem);

      const leafGeo = new THREE.ConeGeometry(0.075, 0.16, 5);
      for (let i = 0; i < 3; i++) {
        const tier = this._shadow(new THREE.Mesh(leafGeo, this.materials.pine));
        tier.position.y = 0.09 + i * 0.065;
        const s = 1.05 - i * 0.22;
        tier.scale.set(s, s, 0.28);
        sprig.add(tier);
      }
      ear.add(sprig);
    }

    return ear;
  }

  /**
   * Update bear puppet pose cleanly every frame based on BearRoundEngine snapshot.
   */
  update(dtSec, snapshot) {
    const dt = Math.min(Math.max(dtSec, 0.001), 0.1);
    this.time += dt;

    const phase = snapshot?.phase ?? ROUND_PHASES.APPROACH;
    const pausedWeak = Boolean(snapshot?.pausedWeakSignal);
    const phaseElapsed = snapshot?.phaseElapsed ?? 0;
    const pulseBpm = snapshot && isPulseReadingValid(snapshot) ? snapshot.signal.pulse.bpm : 0;
    const breathDanger = snapshot?.breathDanger ?? 0;

    // Natural puppet blink timer
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blinkTimer = 2.4 + (Math.sin(this.time * 7.3) * 0.5 + 0.5) * 3.2;
    }
    const autoBlink = this.blinkTimer < 0.16 ? Math.sin((this.blinkTimer / 0.16) * Math.PI) : 0;

    // Heartbeat pulse wave (used for subtle ear/paw tap during chest listen)
    const bps = pulseBpm / 60;
    const beatPhase = (this.time * bps) % 1;
    if (!pulseBpm) this.heartbeatPulse = 0;
    else if (beatPhase < this.lastBeatPhase) {
      this.heartbeatPulse = 1.0;
    }
    this.lastBeatPhase = beatPhase;
    this.heartbeatPulse = Math.max(0, this.heartbeatPulse - dt * 4.5);

    // Target pose parameters (default = curious standing over the snow)
    const target = {
      rootX: 0,
      rootY: 0,
      rootZ: 0.05,
      rootRotY: 0,
      pelvisY: 0.86,
      pelvisRotX: 0.24,
      torsoRotX: 0.26,
      torsoRotZ: 0,
      headRotX: 0.42,
      headRotY: 0,
      headRotZ: 0.08,
      jawRotX: 0.0,
      mouthPout: 0.0,
      upperLidL: -0.96,
      upperLidR: -0.96,
      lowerLidL: 0.72,
      lowerLidR: 0.72,
      browLY: 0.445,
      browRY: 0.445,
      browLRotZ: 0.05,
      browRRotZ: -0.05,
      eyeLookX: 0,
      eyeLookY: -0.18,
      earPerked: 0,
      leftLegX: 0,
      rightLegX: 0,
      leftLegY: 0,
      rightLegY: 0,
      lShoulderX: -0.25,
      lShoulderY: 0,
      lShoulderZ: 0.22,
      lElbowX: -0.45,
      lElbowZ: -0.08,
      rShoulderX: -0.25,
      rShoulderY: 0,
      rShoulderZ: -0.22,
      rElbowX: -0.45,
      rElbowZ: 0.08,
      sniffIntensity: 0,
      speed: 6.5,
    };

    const sway = Math.sin(this.time * 1.35);
    const gentleBob = Math.sin(this.time * 2.1) * 0.02;

    if (pausedWeak) {
      // Step slightly back into a polite waiting pose while signal is weak
      target.rootZ = -0.45;
      target.pelvisRotX = 0.08;
      target.torsoRotX = 0.1;
      target.headRotX = 0.2;
      target.headRotZ = 0.2;
      target.browLY = 0.485;
      target.browRY = 0.465;
      target.speed = 4.5;
    } else if (phase === ROUND_PHASES.CONSENT || phase === ROUND_PHASES.START_CHECK) {
      // Friendly preview silhouette in the snow clearing before round starts
      target.rootZ = -0.4;
      target.rootX = 0.05 * sway;
      target.pelvisRotX = 0.1;
      target.torsoRotX = 0.12;
      target.headRotX = 0.22;
      target.headRotY = sway * 0.16;
      target.headRotZ = Math.sin(this.time * 0.9) * 0.1;
      target.lShoulderX = -0.18;
      target.rShoulderX = -0.18;
      target.eyeLookY = -0.12;
    } else if (phase === ROUND_PHASES.APPROACH) {
      // Heavy lumbering walk forward over the snowbank!
      const p = Math.min(1, phaseElapsed / 4.2);
      const stepWaddle = Math.sin(this.time * 4.4) * (1 - p * 0.55);
      target.rootZ = lerp(-1.55, 0.15, p);
      target.rootY = Math.abs(Math.sin(this.time * 4.4)) * 0.07 * (1 - p * 0.5);
      target.torsoRotZ = stepWaddle * 0.1;
      target.pelvisRotX = lerp(0.08, 0.22, p);
      target.torsoRotX = lerp(0.1, 0.24, p);
      target.headRotX = lerp(0.18, 0.34, p);
      target.headRotZ = 0.12 * Math.sin(this.time * 1.4);
      target.leftLegX = stepWaddle * 0.35;
      target.rightLegX = -stepWaddle * 0.35;
      target.lShoulderX = -0.25 - stepWaddle * 0.22;
      target.rShoulderX = -0.25 + stepWaddle * 0.22;
    } else if (phase === ROUND_PHASES.SNIFF_1_WARN || phase === ROUND_PHASES.SNIFF_2_WARN) {
      // Telegraph: leans in closer, brows start to furrow, nose perks up
      target.rootZ = 0.55;
      target.pelvisY = 0.78;
      target.pelvisRotX = 0.36;
      target.torsoRotX = 0.38;
      target.headRotX = 0.28;
      target.headRotZ = -0.06;
      target.browLY = 0.425;
      target.browRY = 0.425;
      target.browLRotZ = -0.26;
      target.browRRotZ = 0.26;
      target.upperLidL = -0.58;
      target.upperLidR = -0.58;
      target.sniffIntensity = 0.45;
      target.lShoulderX = -0.35;
      target.lShoulderZ = 0.48;
      target.rShoulderX = -0.35;
      target.rShoulderZ = -0.48;
    } else if (phase === ROUND_PHASES.SNIFF_1 || phase === ROUND_PHASES.SNIFF_2) {
      // ICONIC CLOSE-UP SNIFF! Big glossy nose & expressive suspicious eyes fill the center frame!
      const isSecond = phase === ROUND_PHASES.SNIFF_2;
      const sniffCycle = Math.sin(this.time * 6.8);
      const doubleSniff = Math.pow(Math.max(0, Math.sin(this.time * 5.2)), 2);
      const scanYaw = Math.sin(this.time * 1.55) * 0.2;

      target.rootZ = isSecond ? 0.96 : 0.88;
      target.rootX = Math.sin(this.time * 1.2) * 0.06;
      target.pelvisY = 0.68;
      target.pelvisRotX = 0.52;
      target.torsoRotX = 0.42;
      // Lift chin slightly so big sparkling button eyes & furrowed brows shine brightly above the glossy nose!
      target.headRotX = -0.34 + doubleSniff * 0.08;
      target.headRotY = scanYaw;
      target.headRotZ = Math.sin(this.time * 1.1) * 0.1;

      // Suspicious squint & furrowed brows (tightens if breath danger rises!)
      const danger = breathDanger * 0.18;
      target.upperLidL = -0.58 + danger;
      target.upperLidR = -0.62 + danger;
      target.lowerLidL = 0.36;
      target.lowerLidR = 0.36;
      target.browLY = 0.42;
      target.browRY = 0.43;
      target.browLRotZ = -0.36;
      target.browRRotZ = 0.32;
      target.eyeLookX = -scanYaw * 0.9;
      target.eyeLookY = -0.06;
      target.earPerked = 0.25;
      target.sniffIntensity = 1.0;

      // Arms braced out to the sides in snow so they frame the shot without blocking the face!
      target.lShoulderX = -0.42;
      target.lShoulderZ = 0.62;
      target.lElbowX = -0.55;
      target.rShoulderX = isSecond ? -0.58 + Math.sin(this.time * 3.2) * 0.14 : -0.42;
      target.rShoulderZ = -0.62;
      target.rElbowX = -0.55;
      this.sniffPulse = Math.max(0, sniffCycle);
    } else if (phase === ROUND_PHASES.BREATHE_PAUSE_1 || phase === ROUND_PHASES.BREATHE_PAUSE_2) {
      // Bear steps back, relaxes, blinks slowly, scratches ear or lets out a lazy yawn!
      const isSecond = phase === ROUND_PHASES.BREATHE_PAUSE_2;
      target.rootZ = -0.38;
      target.pelvisY = 0.86;
      target.pelvisRotX = 0.1;
      target.torsoRotX = 0.1;
      target.headRotX = 0.18;
      target.headRotY = Math.sin(this.time * 0.85) * 0.32;
      target.headRotZ = 0.16;
      target.browLY = 0.47;
      target.browRY = 0.47;
      target.upperLidL = -0.7;
      target.upperLidR = -0.7;

      if (!isSecond) {
        // Scratch right ear adorably!
        const scratch = Math.sin(this.time * 9.5) * 0.14;
        target.rShoulderX = -2.05;
        target.rShoulderZ = -0.45;
        target.rElbowX = -1.15 + scratch;
        target.headRotZ = -0.14;
      } else {
        // Lazy bear yawn mid-pause!
        const yawnWave = Math.max(0, Math.sin((phaseElapsed - 1.2) * 1.15));
        target.jawRotX = yawnWave * 0.48;
        target.upperLidL = -0.7 + yawnWave * 0.42;
        target.upperLidR = -0.7 + yawnWave * 0.42;
      }
    } else if (phase === ROUND_PHASES.CHEST_LISTEN_WARN || phase === ROUND_PHASES.CHEST_LISTEN) {
      // Bear leans down-left to press its big cupped ear near your chest & eyes you sidelong!
      const tap = this.heartbeatPulse * 0.12;
      target.rootX = -0.24;
      target.rootZ = 0.62;
      target.pelvisY = 0.68;
      target.pelvisRotX = 0.46;
      target.torsoRotX = 0.38;
      target.torsoRotZ = -0.22;
      // Head turned sideways so right ear listens downward while eyes glance right at you!
      target.headRotX = -0.05;
      target.headRotY = 0.36;
      target.headRotZ = -0.58;
      target.eyeLookX = -0.28;
      target.eyeLookY = 0.14;
      target.browLY = 0.48;
      target.browRY = 0.42;
      target.browLRotZ = 0.14;
      target.browRRotZ = 0.28;
      target.upperLidL = -0.62;
      target.upperLidR = -0.54;
      target.earPerked = 0.3;
      // Arms braced wider so the face & ear are completely unobstructed!
      target.rShoulderX = -0.48;
      target.rShoulderZ = -0.52;
      target.rElbowX = -0.45 + tap;
      target.lShoulderX = -0.4;
      target.lShoulderZ = 0.56;
    } else if (phase === ROUND_PHASES.FAIL_OFFENDED || (phase === ROUND_PHASES.RESULT && snapshot?.outcome === 'failed')) {
      // COMEDY GOLD: Bear is deeply offended! Plops down sitting on its butt in snow,
      // hind paws stuck forward, arms folded smugly across chest, ONE eyebrow cocked high!
      const shockBeat = phase === ROUND_PHASES.FAIL_OFFENDED && phaseElapsed < 0.35;

      if (shockBeat) {
        // Brief comedic double-take!
        target.rootZ = 0.2;
        target.pelvisY = 0.94;
        target.pelvisRotX = -0.04;
        target.torsoRotX = -0.05;
        target.headRotX = 0.08;
        target.upperLidL = -1.05;
        target.upperLidR = -1.05;
        target.browLY = 0.53;
        target.browRY = 0.53;
        target.jawRotX = 0.26;
        target.earPerked = 0.35;
        target.lShoulderX = -0.8;
        target.lShoulderZ = 0.78;
        target.rShoulderX = -0.8;
        target.rShoulderZ = -0.78;
        target.speed = 14;
      } else {
        // Sitting down offended with arms crossed across chest & deadpan one-brow-raised stare!
        target.rootX = 0;
        target.rootZ = 0.02;
        target.pelvisY = 0.44; // Plopped right into the snow!
        target.pelvisRotX = -0.05;
        target.torsoRotX = 0.08;
        target.torsoRotZ = -0.04;
        target.headRotX = 0.14;
        target.headRotY = -0.05;
        target.headRotZ = 0.09;

        // Hind legs thrust straight forward toward camera showing cute stitched paw pads!
        target.leftLegX = -1.48;
        target.rightLegX = -1.48;
        target.leftLegY = 0.28;
        target.rightLegY = -0.28;

        // Arms crossed smugly IN FRONT OF the stitched belly so both plush paws read clearly!
        target.lShoulderX = -0.82;
        target.lShoulderY = 0.32;
        target.lShoulderZ = 0.44;
        target.lElbowX = -0.88;
        target.lElbowZ = 0.82;

        target.rShoulderX = -0.92;
        target.rShoulderY = -0.32;
        target.rShoulderZ = -0.44;
        target.rElbowX = -0.94;
        target.rElbowZ = -0.84;

        // Iconic deadpan stare: half-lidded eyes + left brow low furrowed, right brow cocked WAY UP!
        target.upperLidL = -0.24;
        target.upperLidR = -0.52;
        target.lowerLidL = 0.22;
        target.lowerLidR = 0.32;
        target.browLY = 0.405;
        target.browLRotZ = -0.32;
        target.browRY = 0.52;
        target.browRRotZ = 0.28;
        target.mouthPout = 1.0;
        target.earPerked = -0.22;
        target.eyeLookY = -0.05;
        target.speed = 7.5;
      }
    } else if (phase === ROUND_PHASES.VICTORY_DEPART || (phase === ROUND_PHASES.RESULT && snapshot?.outcome === 'passed')) {
      // Convinced you are dead: sighs, turns around showing cute tail, lumbers into the pines!
      const p = phase === ROUND_PHASES.RESULT ? 1 : Math.min(1, phaseElapsed / 2.8);
      const walk = Math.sin(this.time * 5.0);
      target.rootX = lerp(0, 1.35, Math.max(0, (p - 0.2) / 0.8));
      target.rootZ = lerp(0.25, -2.15, Math.max(0, (p - 0.18) / 0.82));
      target.rootRotY = lerp(0, 2.35, Math.min(1, p * 1.6));
      target.pelvisY = 0.86 + Math.abs(walk) * 0.06 * (1 - p * 0.3);
      target.pelvisRotX = 0.14;
      target.torsoRotX = 0.16;
      target.torsoRotZ = walk * 0.1;
      target.headRotX = 0.1;
      target.upperLidL = -0.52;
      target.upperLidR = -0.52;
      target.leftLegX = walk * 0.38;
      target.rightLegX = -walk * 0.38;
      target.lShoulderX = -0.2 + walk * 0.25;
      target.rShoulderX = -0.2 - walk * 0.25;
      target.speed = 5.5;
    }

    // Apply smooth damped interpolation to every puppet joint
    const k = target.speed;
    this.root.position.x = damp(this.root.position.x, target.rootX, k, dt);
    this.root.position.y = damp(this.root.position.y, target.rootY + gentleBob, k, dt);
    this.root.position.z = damp(this.root.position.z, target.rootZ, k, dt);
    this.root.rotation.y = damp(this.root.rotation.y, target.rootRotY, k, dt);

    this.pelvis.position.y = damp(this.pelvis.position.y, target.pelvisY, k, dt);
    this.pelvis.rotation.x = damp(this.pelvis.rotation.x, target.pelvisRotX, k, dt);

    this.torso.rotation.x = damp(this.torso.rotation.x, target.torsoRotX + Math.sin(this.time * 1.6) * 0.018, k, dt);
    this.torso.rotation.z = damp(this.torso.rotation.z, target.torsoRotZ, k, dt);

    this.head.rotation.x = damp(this.head.rotation.x, target.headRotX, k + 1.5, dt);
    this.head.rotation.y = damp(this.head.rotation.y, target.headRotY, k + 1.5, dt);
    this.head.rotation.z = damp(this.head.rotation.z, target.headRotZ, k + 1.5, dt);

    // Legs
    this.leftLeg.rotation.x = damp(this.leftLeg.rotation.x, target.leftLegX, k, dt);
    this.rightLeg.rotation.x = damp(this.rightLeg.rotation.x, target.rightLegX, k, dt);
    this.leftLeg.rotation.y = damp(this.leftLeg.rotation.y, target.leftLegY, k, dt);
    this.rightLeg.rotation.y = damp(this.rightLeg.rotation.y, target.rightLegY, k, dt);

    // Arms
    this.leftArm.shoulder.rotation.x = damp(this.leftArm.shoulder.rotation.x, target.lShoulderX, k, dt);
    this.leftArm.shoulder.rotation.y = damp(this.leftArm.shoulder.rotation.y, target.lShoulderY, k, dt);
    this.leftArm.shoulder.rotation.z = damp(this.leftArm.shoulder.rotation.z, target.lShoulderZ, k, dt);
    this.leftArm.elbow.rotation.x = damp(this.leftArm.elbow.rotation.x, target.lElbowX, k, dt);
    this.leftArm.elbow.rotation.z = damp(this.leftArm.elbow.rotation.z, target.lElbowZ, k, dt);

    this.rightArm.shoulder.rotation.x = damp(this.rightArm.shoulder.rotation.x, target.rShoulderX, k, dt);
    this.rightArm.shoulder.rotation.y = damp(this.rightArm.shoulder.rotation.y, target.rShoulderY, k, dt);
    this.rightArm.shoulder.rotation.z = damp(this.rightArm.shoulder.rotation.z, target.rShoulderZ, k, dt);
    this.rightArm.elbow.rotation.x = damp(this.rightArm.elbow.rotation.x, target.rElbowX, k, dt);
    this.rightArm.elbow.rotation.z = damp(this.rightArm.elbow.rotation.z, target.rElbowZ, k, dt);

    // Jaw & pout mouth swap
    this.jaw.rotation.x = damp(this.jaw.rotation.x, target.jawRotX, 9, dt);
    const showPout = target.mouthPout > 0.5;
    this.mouthLeft.visible = !showPout;
    this.mouthRight.visible = !showPout;
    this.mouthPoutMesh.visible = showPout;

    // Eyelids + natural blink
    const blinkL = lerp(target.upperLidL, 0.35, autoBlink);
    const blinkR = lerp(target.upperLidR, 0.35, autoBlink);
    this.leftEye.upperLidPivot.rotation.x = damp(this.leftEye.upperLidPivot.rotation.x, blinkL, 18, dt);
    this.rightEye.upperLidPivot.rotation.x = damp(this.rightEye.upperLidPivot.rotation.x, blinkR, 18, dt);
    this.leftEye.lowerLidPivot.rotation.x = damp(this.leftEye.lowerLidPivot.rotation.x, target.lowerLidL, 12, dt);
    this.rightEye.lowerLidPivot.rotation.x = damp(this.rightEye.lowerLidPivot.rotation.x, target.lowerLidR, 12, dt);

    // Eye gaze
    this.leftEye.ball.rotation.y = damp(this.leftEye.ball.rotation.y, -Math.PI / 2 + target.eyeLookX, 10, dt);
    this.rightEye.ball.rotation.y = damp(this.rightEye.ball.rotation.y, -Math.PI / 2 + target.eyeLookX, 10, dt);
    this.leftEye.ball.rotation.z = damp(this.leftEye.ball.rotation.z, target.eyeLookY, 10, dt);
    this.rightEye.ball.rotation.z = damp(this.rightEye.ball.rotation.z, target.eyeLookY, 10, dt);

    // Eyebrows
    this.leftBrow.position.y = damp(this.leftBrow.position.y, target.browLY, 12, dt);
    this.rightBrow.position.y = damp(this.rightBrow.position.y, target.browRY, 12, dt);
    this.leftBrow.rotation.z = damp(this.leftBrow.rotation.z, target.browLRotZ, 12, dt);
    this.rightBrow.rotation.z = damp(this.rightBrow.rotation.z, target.browRRotZ, 12, dt);

    // Ears subtle wiggle + perk
    const earWiggle = Math.sin(this.time * 3.1) * 0.03;
    this.leftEar.rotation.x = damp(this.leftEar.rotation.x, target.earPerked + earWiggle, 9, dt);
    this.rightEar.rotation.x = damp(this.rightEar.rotation.x, target.earPerked - earWiggle, 9, dt);

    // Nose & whisker sniff twitch!
    const sniffTwitch = target.sniffIntensity * Math.sin(this.time * 16.5) * 0.045;
    this.noseGroup.scale.set(1 + sniffTwitch, 1 - sniffTwitch * 0.6, 1 + sniffTwitch);
    this.noseGroup.position.y = 0.085 + target.sniffIntensity * Math.abs(Math.sin(this.time * 5.2)) * 0.022;
    for (const w of this.whiskers) {
      w.group.rotation.z = w.side * (target.sniffIntensity * Math.sin(this.time * 18.0) * 0.14);
    }

    // Secondary scarf tail sway: strictly clamped forward (negative X) so tails NEVER clip backward into belly!
    const scarfHangX = -Math.max(0, this.torso.rotation.x + this.pelvis.rotation.x) * 0.55 - 0.04;
    this.scarfTailA.rotation.x = damp(this.scarfTailA.rotation.x, Math.max(-0.58, Math.min(-0.02, scarfHangX)), 7, dt);
    this.scarfTailB.rotation.x = damp(this.scarfTailB.rotation.x, Math.max(-0.52, Math.min(-0.02, scarfHangX * 0.9)), 6, dt);
    this.scarfTailA.rotation.z = 0.06 + Math.sin(this.time * 2.2) * 0.04;
    this.scarfTailB.rotation.z = -0.06 + Math.cos(this.time * 1.9) * 0.04;
  }
}
