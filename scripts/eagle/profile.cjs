'use strict';
// A single host-selected id. The renderer cannot provide filenames to IPC.
const eagle = Object.freeze({
  id: 'eagle',
  asset: 'assets/own/eagle.glb',
  peckTime: 18 / 60,
  clips: Object.freeze({
    idle: 'idle-breathe', look: 'look-around', stare: 'one-eye-stare',
    blink: 'blink', third: 'third-lid-blink', blush: 'blush-ruff-puff',
    hop: 'hop', walk: 'walk', glide: 'glide-in', land: 'flare-and-land',
    takeOff: 'take-off', attack: 'attack', ruffle: 'wing-ruffle', bow: 'bow',
    flight: 'slow-fly', landing: 'slow-to-land',
  }),
  bones: Object.freeze({
    head: 'Head', upperBill: 'UpperBill', lowerBill: 'LowerBill',
    eye: 'Eye_', foot: 'Foot_', toe: 'Toe2_', neck: 'Neck',
  }),
});
module.exports = Object.freeze({ eagle });
