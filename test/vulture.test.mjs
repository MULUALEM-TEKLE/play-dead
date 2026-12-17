import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone } from 'three';
import { measureJoints } from '../scripts/vulture/measure.mjs';
import { buildEyes } from '../src/scene/vulture-eyes.mjs';

function joint(name) {
  const bone = new Bone();
  bone.name = name;
  return bone;
}

test('half-frame checks separate steady flight, a foot slip and a quick head turn', () => {
  const bones = ['Bird_L_Foot', 'Bird_R_Toe', 'Wing', 'Head'].map(joint);
  const [foot, , wing, head] = bones;
  const run = slip => measureJoints(bones, t => {
    wing.position.x = 6 * t;
    foot.position.z = slip && t === 6 ? 0.01 : 0;
    head.position.y = t === 6.5 ? 0.02 : 0;
    for (const bone of bones) bone.updateMatrixWorld();
  });
  const smooth = run(false);
  assert.equal(smooth.samples, 1441);
  assert.equal(smooth.travelMm, 50);
  assert.equal(smooth.jumpMm, 0);
  assert.equal(smooth.headJumpMm, 40);
  assert.equal(smooth.plantedDriftMm, 0);
  const slip = run(true);
  assert.equal(slip.jumpMm, 20);
  assert.equal(slip.plantedDriftMm, 10);
  assert.deepEqual(slip.worst.jump, { bone:foot.name, t:6 });
});

test('motion check rejects missing feet and invalid transforms', () => {
  const left = joint('Bird_L_Foot'), right = joint('Bird_R_Foot');
  assert.throws(() => measureJoints([left], () => {}), /Missing planted feet/);
  assert.throws(() => measureJoints([left,right], () => {
    left.matrixWorld.elements[12] = NaN;
  }), /Nonfinite/);
});

test('the iris moves under a stationary cornea with two independent lids', () => {
  const head = joint('Bip01_Head'), l = joint('BN_Eye_L'), r = joint('BN_Eye_R');
  head.add(l,r);
  const eyes = buildEyes({Bip01_Head:head, BN_Eye_L:l, BN_Eye_R:r}, {uWinter:{value:null}});
  const orbits = head.children.filter(node => node.isGroup);
  assert.equal(orbits.length, 2);
  const neutral = {glance:0, lid:0, membrane:0, tilt:0, fluster:0};
  eyes.set(neutral);
  const before = orbits.map(o => o.children.map(mesh => mesh.quaternion.clone()));
  eyes.set({...neutral,glance:0.3,membrane:1,lid:0.1});
  let triangles = 0;
  for (const [i,orbit] of orbits.entries()) {
    const [globe, dome] = orbit.children;
    assert.ok(globe.quaternion.angleTo(before[i][0]) > 0.1);
    assert.ok(dome.quaternion.equals(before[i][1]));
    assert.equal(dome.material.uniforms.lid.value,0.1);
    assert.equal(dome.material.uniforms.third.value,1);
    triangles += (globe.geometry.index.count + dome.geometry.index.count)/3;
  }
  assert.equal(eyes.triangles, triangles);
  eyes.set(neutral);
  assert.ok(orbits[0].children[0].quaternion.equals(before[0][0]));
});
