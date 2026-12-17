import birds from '../../scripts/eagle/profile.cjs';

// The only clock for the instructions, the two stares and the visit.
export const VISIT = Object.freeze({
  REST: 'rest',
  LAND: 'land',
  STARE_1: 'stare_1',
  BLINK_BREAK: 'blink_break',
  STARE_2: 'stare_2',
  FLY: 'fly',
  FLUSTERED: 'flustered',
});

export const VISIT_SECONDS = Object.freeze({
  [VISIT.REST]: 7,
  [VISIT.LAND]: 13,
  [VISIT.STARE_1]: 4,
  [VISIT.BLINK_BREAK]: 10,
  [VISIT.STARE_2]: 6,
  [VISIT.FLY]: 9,
  [VISIT.FLUSTERED]: 1.6, // = ATTACK_SEC in attack.mjs
});

// Seconds into the caught dive when the eagle's beak hits the lens. The
// screen crack and the peck sound start here; set it from the eagle clip.
export const peckTime = birds.eagle.peckTime;

export function isStare(phase) {
  return phase === VISIT.STARE_1 || phase === VISIT.STARE_2;
}

export function visitPrompt(phase, t, forgiven) {
  const cue = (headline, subline, tone = 'breathe') =>
    ({ headline, subline, tone, holdRemainingSec: null, holdMaxSec: null });
  if (isStare(phase)) {
    const cap = VISIT_SECONDS[phase];
    const left = Math.max(0, cap - t);
    return {
      ...cue('Don’t blink', forgiven
        ? '“That was my third eyelid.” One blink forgiven.'
        : 'One eye on you. Keep breathing.', 'hold'),
      headline: 'Don’t blink · ' + left.toFixed(1) + ' s',
      holdRemainingSec: left, holdMaxSec: cap,
    };
  }
  switch (phase) {
    case VISIT.REST:
      return cue('Breathe freely', t < 3.5 ? 'The bear is gone.' : 'Someone else would like a second opinion.');
    case VISIT.LAND:
      return cue('Blink now', t < 5 ? 'A bald eagle. Very polite. Very nosy. Checking if you are dead.' :
        t < 9 ? 'When it turns one eye on you, don’t blink.' : 'First stare in ' + Math.ceil(13-t) + ' · 4 seconds', t < 9 ? 'breathe' : 'alert');
    case VISIT.BLINK_BREAK:
      return cue('Blink now', t < 6 ? 'It has another eye. Of course it does.' :
        'Last stare in ' + Math.ceil(10-t) + ' · 6 seconds', t < 6 ? 'breathe' : 'alert');
    case VISIT.FLY:
      return cue('Blink now', t < 4 ? 'The inspection is over.' : 'Lunch is cancelled.');
    case VISIT.FLUSTERED:
      return cue('Blink now', 'Two blinks. How embarrassing for both of you.', 'fail');
  }
}
