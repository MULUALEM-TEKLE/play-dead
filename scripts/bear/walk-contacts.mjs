// Paw contact frames of the authored walk clip, read from motion.py.
// walk(): s = (t + lead) / period; leg j swings while (s - phases[j]) mod 1 < swing.
// A paw touches down when that phase reaches swing and lifts off at 0.
// node scripts/bear/walk-contacts.mjs > src/scene/bear-walk-contacts.json
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function walkContacts(source = readFileSync(new URL('./motion.py', import.meta.url), 'utf8')) {
  const num = expr => Function(`return (${expr})`)();
  const value = name => num(source.match(new RegExp(`^${name} = (.+)$`, 'm'))[1]);
  const period = value('period'), swing = value('swing');
  const phases = JSON.parse(source.match(/^phases = (\[.+\])$/m)[1]);
  const lead = num(source.match(/s = \(t \+ (.+?)\) \/ period/)[1]);
  const frames = Math.round(period * 30);
  // motion.py legs[j] order: left fore, right fore, left hind, right hind.
  const paws = ['ForePaw_L', 'ForePaw_R', 'HindPaw_L', 'HindPaw_R'];
  const at = s => Math.round((((s * period - lead) % period + period) % period) * 30);
  return {
    clip: 'walk', fps: 30, frames, periodSec: +period.toFixed(6),
    note: 'Touchdown and lift-off frames in the looping walk clip (frame 0 = clip time 0). Use touchdown for prints, puffs and step sounds.',
    contacts: paws.map((paw, j) => ({
      paw,
      touchdownFrame: at(phases[j] + swing),
      touchdownSec: +(at(phases[j] + swing) / 30).toFixed(4),
      liftoffFrame: at(phases[j]),
    })),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(walkContacts(), null, 2));
}
