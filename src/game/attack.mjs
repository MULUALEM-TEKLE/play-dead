// The attack when you are caught: one jolt per caught verdict, then the card.
// Pure timing. The overlay draws it and the sound engine plays its cues.
import { ROUND_PHASES as P } from './bear-round.mjs';
import { peckTime } from './vulture-round.mjs';
import EAGLE from '../scene/eagle-sound-contacts.json' with { type: 'json' };

export const ATTACK_SEC = 1.6;
export const BEAR_ATTACK_SEC = 2.0; // the bear's own attack clip, swipe at about 1 s
export const CALM_BPM = 64;
// Hit times when the scene reports none: the felt bear and the eagle's peck.
const FIXED_HIT = { bear: 0.36, eagle: peckTime };

export class AttackDirector {
  constructor() { this.reset(); }

  // Retry clears everything in one call.
  reset() {
    this.kind = null;     // 'bear' | 'eagle' | null
    this.t = 0;
    this.bpm = null;      // the player's last stable pulse, or null
    this.beat = 0;        // beat phase in [0, 1)
    this.beats = 0;       // whole beats since the hit
    this.plays = 0;
    this.hitAt = null;    // seconds after the start when the paw or beak hits the lens
    this._armed = true;
  }

  // Returns the cues to play this frame. `swipe` comes from a scene with the
  // bear's attack clip: the hit is the frame its paw crosses the lens.
  update(dt, snap, swipe = null) {
    const caught = snap.phase === P.FAIL_OFFENDED || snap.phase === P.FLUSTERED;
    const cues = [];
    if (caught && this._armed) {
      this._armed = false;
      this.kind = snap.phase === P.FLUSTERED ? 'eagle' : 'bear';
      this.t = 0;
      this.beat = 0;
      this.beats = 0;
      this.plays += 1;
      this.hitAt = null;
      this.swipe = this.kind === 'bear' ? swipe : null;
      const bpm = snap.displayPulse;
      this.bpm = Number.isFinite(bpm) && bpm > 30 && bpm < 220 ? Math.round(bpm) : null;
      cues.push(this.kind === 'bear' ? { type: 'roar' } : { type: 'peck', at: peckTime, wings: EAGLE.attackBeats });
      cues.push({ type: 'heart', gain: 0.8 });
      return cues;
    }
    if (!this.kind) return cues;
    this.t += dt;
    if (this.hitAt === null) {
      const real = this.kind === 'bear' && swipe;
      // ponytail: a paw that never crosses the lens still tears at 1.4 s.
      if (real ? swipe.hit || this.t >= 1.4 : this.t >= FIXED_HIT[this.kind]) {
        this.hitAt = this.t;
        this.swipe = real ? swipe : null;
        if (this.kind === 'bear') cues.push({ type: 'claw' });
      }
    }
    this.beat += dt * (this.bpm ?? CALM_BPM) / 60;
    if (this.beat >= 1) {
      this.beat -= Math.floor(this.beat);
      this.beats += 1;
      cues.push({ type: 'heart', gain: snap.phase === P.RESULT ? 0.35 : 0.8 });
    }
    return cues;
  }

  get active() { return this.kind !== null; }
  get cardReady() { return this.kind !== null && this.t >= ATTACK_SEC; }
}

// Lub-dub light envelope for the red bleed, peak 1 at the first thump.
export function beatPulse(phase) {
  const lub = Math.exp(-((phase - 0.02) ** 2) / 0.0025);
  const dub = 0.6 * Math.exp(-((phase - 0.2) ** 2) / 0.003);
  return Math.min(1, lub + dub);
}
