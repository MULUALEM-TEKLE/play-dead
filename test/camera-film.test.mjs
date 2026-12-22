import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPacer } from '../src/scene/camera-film.mjs';

const run = (pacer, ms, frames) => { for (let i = 0; i < frames; i++) pacer.frame(ms); };

test('resolution holds at 60 fps, gives way when slow and stops at the floor', () => {
  const pacer = buildPacer();
  run(pacer, 16.7, 2000);
  assert.equal(pacer.scale, 1);
  run(pacer, 24, 120);
  assert.ok(pacer.scale < 1);
  run(pacer, 40, 2000);
  assert.equal(pacer.scale, 0.62);
  pacer.frame(4000);
  run(pacer, 8.3, 6000);
  assert.equal(pacer.scale, 1);
});

test('a step up that fails is not tried again', () => {
  const pacer = buildPacer();
  let steps = 0, last = 1;
  for (let i = 0; i < 20000; i++) {
    pacer.frame(pacer.scale > 0.9 ? 22 : 14);
    if (pacer.scale !== last) { steps++; last = pacer.scale; }
  }
  assert.equal(steps, 3);
  assert.ok(pacer.scale < 0.9);
});
