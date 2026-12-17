import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLEARING_POS,
  VALLEY_SUN_DIR,
  bankDistance,
  generateAnimalTracks,
  generateValleyRocks,
  groundHeight,
  riverCenter,
  riverHalfWidth,
  waterDepth,
} from '../src/scene/valley-geo.mjs';
import { planValleyForest } from '../src/scene/valley-trees.mjs';
import { VALLEY_VIEWS, computeValleyViewPose } from '../src/scene/valley-scene.mjs';

test('valley keeps exact bear-close sun direction and valid river channel geometry', () => {
  const expectedLen = Math.hypot(0.310, 0.48, -0.82);
  assert.ok(Math.abs(VALLEY_SUN_DIR[0] - 0.310 / expectedLen) < 1e-6);
  assert.ok(Math.abs(VALLEY_SUN_DIR[1] - 0.48 / expectedLen) < 1e-6);
  assert.ok(Math.abs(VALLEY_SUN_DIR[2] - -0.82 / expectedLen) < 1e-6);

  // River centre is submerged; right clearing is dry snow above water level
  for (const z of [-120, -45, 0, 20]) {
    const cx = riverCenter(z);
    assert.ok(riverHalfWidth(z) > 3.5, `river width reasonable at z=${z}`);
    assert.ok(waterDepth(cx, z) > 0.7, `channel has depth at z=${z}`);
  }
  assert.ok(bankDistance(CLEARING_POS.x, CLEARING_POS.z) > 2.0);
  assert.ok(groundHeight(CLEARING_POS.x, CLEARING_POS.z) > 0.45);
});

test('valley three views match spec (wide along river, down 3 m over clearing, lying up at sky)', () => {
  assert.deepEqual(VALLEY_VIEWS, ['wide', 'down', 'lying']);

  const clearY = groundHeight(CLEARING_POS.x, CLEARING_POS.z);
  const wide = computeValleyViewPose('wide');
  const down = computeValleyViewPose('down');
  const lying = computeValleyViewPose('lying');

  assert.ok(wide.target.z < wide.position.z - 40, 'wide looks upstream along river');
  assert.ok(Math.abs(down.position.y - (clearY + 3.0)) < 0.05, 'down sits 3 m over snow clearing');
  assert.ok(down.target.y < down.position.y - 2.0, 'down looks down at clearing');
  assert.ok(lying.position.y < clearY + 0.35, 'lying sits at supine player eye height');
  assert.ok(lying.target.y > lying.position.y + 5.0, 'lying looks up into trees and sky');
});

test('valley forest and props are grounded with no trees inside the river or clearing', () => {
  const plan = planValleyForest();
  const allTrees = [...plan.heroA, ...plan.heroB, ...plan.mid, ...plan.far];
  assert.ok(plan.heroA.length + plan.heroB.length >= 12);
  assert.ok(plan.mid.length >= 60);
  assert.ok(plan.far.length >= 200);

  for (const t of allTrees) {
    assert.ok(bankDistance(t.x, t.z) >= 1.9, 'no tree planted inside river');
    const gy = groundHeight(t.x, t.z);
    assert.ok(t.y <= gy - 0.1 && t.y >= gy - 0.6, 'tree base rooted into snow');
  }

  const rocks = generateValleyRocks();
  assert.ok(rocks.some((r) => r.isPerch), 'has riverside perch boulder');
  assert.ok(rocks.filter((r) => r.inRiver).length >= 15, 'has river boulders for wakes');

  const tracks = generateAnimalTracks();
  assert.ok(tracks.filter((p) => p.kind === 'bear').length >= 10, 'has bear track trail');
});
