// The attack when you are caught: one jolt per caught verdict, then the card.
// Pure timing. The overlay draws it and the sound engine plays its cues.
import { ROUND_PHASES as P } from './bear-round.mjs';

export const ATTACK_SEC = 1.6;
export const CALM_BPM = 64;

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
    this._armed = true;
  }

  // Returns the cues to play this frame.
  update(dt, snap) {
    const caught = snap.phase === P.FAIL_OFFENDED || snap.phase === P.FLUSTERED;
    const cues = [];
    if (caught && this._armed) {
      this._armed = false;
      this.kind = snap.phase === P.FLUSTERED ? 'eagle' : 'bear';
      this.t = 0;
      this.beat = 0;
      this.beats = 0;
      this.plays += 1;
      const bpm = snap.displayPulse;
      this.bpm = Number.isFinite(bpm) && bpm > 30 && bpm < 220 ? Math.round(bpm) : null;
      cues.push({ type: this.kind === 'bear' ? 'roar' : 'peck' });
      cues.push({ type: 'heart', gain: 0.8 });
      return cues;
    }
    if (!this.kind) return cues;
    this.t += dt;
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
