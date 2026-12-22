import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { buildBearStrands } from '../src/scene/shell-fur.mjs';

// Small synthetic patch with three different joint influences.
// The art file is neither required nor read by this test.
function patch(mask, options = {}) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([
    0, 0, 0.5,  0.01, 0, 0.5,  0, 0.01, 0.5,
  ], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute([0,0,0,0, 1,0,0,0, 2,0,0,0], 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1,0,0,0, 1,0,0,0, 1,0,0,0], 4));
  const source = new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial());
  source.bind(new THREE.Skeleton([new THREE.Bone(), new THREE.Bone(), new THREE.Bone()]));
  const analysis = {
    outerSkin: [1,1,1],
    weldedNormals: [0,0,1, 0,0,1, 0,0,1],
    furCombArr: [0,1,0, 0,1,0, 0,1,0],
    furParamsArr: [mask,0.02,0,0.4, mask,0.02,0,0.4, mask,0.02,0,0.4],
  };
  return buildBearStrands(source, analysis, {}, { isHeadMesh: true, ...options });
}

test('bare skin has no strands, including at zero coverage', () => {
  const bare = patch(0).geometry;
  assert.equal(bare.instanceCount, 0);
  assert.equal(bare.attributes.skinWeight.itemSize, 4);
});

test('strand roots are deterministic and follow the skin at their exact attachment point', () => {
  const coat = patch(1).geometry;
  const { aRoot, aUV, skinWeight, skinIndex } = coat.attributes;
  assert.ok(coat.instanceCount > 10);
  assert.deepEqual(aRoot.array, patch(1).geometry.attributes.aRoot.array);
  for (let i = 0; i < coat.instanceCount; i++) {
    const weight = [0, 0, 0];
    for (let k = 0; k < 4; k++) {
      weight[skinIndex.getComponent(i,k)] += skinWeight.getComponent(i,k);
    }
    assert.ok(Math.abs(weight[0] + weight[1] + weight[2] - 1) < 1e-6);
    assert.ok(Math.abs(weight[1] - aUV.getX(i)) < 1e-6);
    assert.ok(Math.abs(weight[2] - aUV.getY(i)) < 1e-6);
    assert.ok(Math.abs(aRoot.getX(i) - 0.01 * weight[1]) < 1e-6);
    assert.ok(Math.abs(aRoot.getY(i) - 0.01 * weight[2]) < 1e-6);
  }
});

test('light ruff strands puff independently and leave bear defaults intact', () => {
  const bear = patch(1);
  const puff = { value:0 };
  const ruff = patch(1, { rootsPerM2:200000, singleTriangle:true, widthScale:0.5, puff });
  assert.equal(ruff.stats.strands, 10);
  assert.equal(ruff.stats.totalTriangles, 10);
  assert.equal(ruff.geometry.index.count, 3);
  assert.equal(ruff.geometry.attributes.aStyle.getX(0), bear.geometry.attributes.aStyle.getX(0) / 2);
  assert.equal(bear.geometry.drawRange.count, 9);
  assert.equal(bear.geometry.index.count, 12); // plus one straight hair for far coats
  assert.equal(bear.stats.totalTriangles, bear.stats.strands * 3);
  puff.value = 1;
  assert.equal(ruff.material.uniforms.uPuff.value, 1);
  assert.equal(bear.material.uniforms.uPuff.value, 0);
});
