import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import CONTACTS from '../src/scene/bear-walk-contacts.json' with { type: 'json' };

// A Web Audio stand-in that records every source start.
const started = [];
const param = () => ({ value: 0, setValueAtTime() {}, setTargetAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} });
const node = extra => ({ connect: n => n, ...extra });
class FakeContext {
  constructor() { this.currentTime = 0; this.sampleRate = 48000; this.destination = node(); }
  createGain() { return node({ gain: param() }); }
  createDynamicsCompressor() { return node({ threshold: param(), ratio: param(), knee: param(), attack: param(), release: param() }); }
  createWaveShaper() { return node({}); }
  createBiquadFilter() { return node({ frequency: param(), Q: param() }); }
  createStereoPanner() { return node({ pan: param() }); }
  createPanner() { return node({ positionX: param(), positionY: param(), positionZ: param() }); }
  createBuffer(c, n) { return { getChannelData: () => new Float32Array(n) }; }
  createBufferSource() {
    const src = node({ playbackRate: param(), start: at => started.push({ at, buffer: src.buffer }) });
    return src;
  }
}
globalThis.OfflineAudioContext = class { decodeAudioData(bytes) { return Promise.resolve({ duration: 0.4, bytes: bytes.byteLength }); } };
// The loader fetches the real manifest and files, so a missing clip fails here.
globalThis.fetch = async url => {
  const file = new URL('..' + url, import.meta.url);
  const bytes = fs.readFileSync(file);
  return { json: async () => JSON.parse(bytes), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) };
};
const { SoundEngine, Bag, CUES, loadSoundBank } = await import('../src/audio/sound-engine.mjs');

test('bags never play one take twice in a row and use every take', () => {
  const bag = new Bag(6);
  const seen = [];
  for (let i = 0; i < 120; i++) seen.push(bag.next());
  for (let i = 1; i < seen.length; i++) assert.notEqual(seen[i], seen[i - 1]);
  for (let k = 0; k < 6; k++) assert.equal(seen.slice(0, 6).filter(v => v === k).length, 1);
});

test('every cue has takes in the bank', async () => {
  const bank = await loadSoundBank();
  for (const [type, { keys }] of Object.entries(CUES)) {
    assert.ok(keys.some(k => bank[k]?.length), type);
  }
  assert.ok(bank['bear-step'].length >= 12);
});

test('each paw step starts on its contact frame with a take from its side', async () => {
  await loadSoundBank();
  const engine = new SoundEngine();
  engine._connect(new FakeContext());
  const steps = [];
  for (let cycle = 0; cycle < 3; cycle++) {
    for (const [paw, c] of CONTACTS.contacts.entries()) {
      steps.push({ at: (cycle * CONTACTS.frames + c.touchdownFrame) / 30, paw });
    }
  }
  steps.sort((a, b) => a.at - b.at);
  const half = Math.floor((await loadSoundBank())['bear-step'].length / 2);
  const bank = await loadSoundBank();
  let last = null;
  for (const { at, paw } of steps) {
    started.length = 0;
    engine.playCue({ type: 'step', dist: 4, pan: 0.2, paw, speed: 1 }, at);
    assert.equal(started.length, 1);
    // Scheduled on the audio clock at the contact time itself: well inside one frame.
    assert.ok(Math.abs(started[0].at - at) < 1 / 60 / 10);
    const index = bank['bear-step'].indexOf(started[0].buffer);
    assert.equal(Math.floor(index / half), paw % 2);
    assert.notEqual(started[0].buffer, last);
    last = started[0].buffer;
  }
});
