import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { resolveBearRig } from '../src/scene/bear-rig-table.mjs';
import { BearPose } from '../src/scene/bear-pose.mjs';
import { BearRoundScene } from '../src/scene/bear-round-scene.mjs';
import { walkContacts } from '../scripts/bear/walk-contacts.mjs';
import CONTACTS from '../src/scene/bear-walk-contacts.json' with { type: 'json' };

test('walk contact file matches the authored walk and steps in a lateral sequence', () => {
  assert.deepEqual(CONTACTS, walkContacts());
  const down = Object.fromEntries(CONTACTS.contacts.map(c => [c.paw, c.touchdownFrame]));
  // Left hind, left fore, right hind, right fore; each fore lands 8 frames after its hind.
  const order = ['HindPaw_L', 'ForePaw_L', 'HindPaw_R', 'ForePaw_R'].map(p => down[p]);
  const gaps = order.map((f, i) => (order[(i + 1) % 4] - f + 40) % 40);
  assert.deepEqual(gaps, [8, 12, 8, 12]);
});

test('the walk holds at least two paws, with three planted during transfers', () => {
  const { frames, contacts } = CONTACTS;
  const support = Array.from({ length: frames }, (_, f) => contacts.filter(c => {
    const duration = (c.liftoffFrame - c.touchdownFrame + frames) % frames;
    return (f - c.touchdownFrame + frames) % frames < duration;
  }).length);
  assert.equal(Math.min(...support), 2);
  assert.equal(support.filter(n => n === 3).length, 8);
});

test('the bear plants its last approach and first exit steps in world space at 48 and 60 Hz', async () => {
  const loader = new GLTFLoader().register(() => ({
    name: 'contact-test', loadTexture: () => Promise.resolve(null),
  }));
  const bytes = readFileSync(new URL('../assets/own/bear.glb', import.meta.url));
  for (const hz of [48, 60]) {
    const gltf = await loader.parseAsync(bytes.buffer, '');
    const scene = new BearRoundScene(null);
    scene.rig = resolveBearRig(gltf);
    scene.bearRigRoot = new THREE.Group().add(gltf.scene);
    scene.poseSampler = new BearPose(scene.rig);
    for (const {bone, pos} of scene.poseSampler.joints) scene._restBonePos.set(bone.name, pos);
    scene.camera = new THREE.PerspectiveCamera();
    scene.sunLight = new THREE.DirectionalLight();
    scene.renderer = { compile() {} };
    scene._buildPlayer = () => {};
    const marks = [];
    scene.env = {
      resetSteam() {}, emitSnowPuff() {},
      trail: { reset() {}, heightHere: (x, z) => 0.03 * x + 0.01 * z,
        stamp: (x, z) => marks.push([x, z]) },
      pawContacts: CONTACTS.contacts.map(() => new THREE.Vector3()),
    };
    scene._initRound();
    const arrivalSnow = scene.sharedUniforms.uSnowSkin.value.toArray();
    assert.ok(arrivalSnow.every(amount => amount > 0 && amount === arrivalSnow[0]));
    scene.bearRigRoot.visible = true;
    scene.bearRigRoot.position.set(0,0,0);
    const stopPlants = new Map(), previous = new Map();
    for (let frame = -2 * hz; frame <= hz; frame++) {
      const relative = frame / hz;
      scene.bearRigRoot.position.set(0, 0, Math.min(0, relative) * scene.walkSpeed);
      if (relative < 0) {
        scene._sample('walk', scene.walkSec + relative, 1, 0, true);
      } else {
        scene._sample('look', relative, relative, .48);
      }
      scene._plantLastStride(relative);
      scene._groundPose();
      scene._detectSteps();
      for (const p of scene._paws) {
        const toe = p.bone.children[0].getWorldPosition(new THREE.Vector3());
        if (p.down) {
          const start = stopPlants.get(p) ?? toe;
          assert.ok(Math.hypot(toe.x - start.x, toe.z - start.z) < .001, `${p.bone.name} slid at ${frame}`);
          stopPlants.set(p, start);
        } else stopPlants.delete(p);
        const prev = previous.get(p) ?? toe;
        assert.ok(Math.hypot(toe.x - prev.x, toe.z - prev.z) * hz < 3.5, `${p.bone.name} jumped at ${frame}`);
        previous.set(p, toe);
      }
    }
    assert.equal(stopPlants.size, 4);
    marks.length = 0;
    scene._cues = [];
    scene.bearRigRoot.position.set(0,0,0);
    scene._sample('leave', scene.poseSampler.clips.leave.duration, 1, 0);
    scene._groundPose();
    scene._detectSteps();
    const planted = new Map();
    for (let frame = 0; frame <= 2 * hz; frame++) {
      for (const p of scene._paws) {
        const toe = p.bone.children[0].getWorldPosition(new THREE.Vector3());
        if (p.down) {
          const start = planted.get(p) ?? toe;
          assert.ok(start.distanceTo(toe) < 0.001, `${hz} Hz ${p.bone.name} slid ${start.distanceTo(toe)} m at ${frame}`);
          planted.set(p, start);
        } else planted.delete(p);
      }
      scene.bearRigRoot.position.y = 0;
      scene._walkOff(frame / hz);
      scene._groundPose();
      scene._detectSteps();
    }
    // The right forepaw is still bearing weight when the incoming loop
    // crosses a touchdown from its previous cycle. Never stamp it twice.
    assert.equal(marks.length, 5);
    assert.deepEqual(scene.sharedUniforms.uSnowSkin.value.toArray(), arrivalSnow);
    assert.deepEqual(scene._cues.filter(c => c.type === 'step').map(c => c.paw), [2, 0, 3, 1, 2]);
  }
});
