import assert from 'node:assert/strict';
import test from 'node:test';
import { walkContacts } from '../scripts/bear/walk-contacts.mjs';
import CONTACTS from '../src/scene/bear-walk-contacts.json' with { type: 'json' };

test('walk contact file matches the authored walk and steps in a lateral sequence', () => {
  assert.deepEqual(CONTACTS, walkContacts());
  const down = Object.fromEntries(CONTACTS.contacts.map(c => [c.paw, c.touchdownFrame]));
  // Left hind, left fore, right hind, right fore; each fore lands 8 frames after its hind.
  const order = ['HindPaw_L', 'ForePaw_L', 'HindPaw_R', 'ForePaw_R'].map(p => down[p]);
  const gaps = order.map((f, i) => (order[(i + 1) % 4] - f + 40) % 40);
  assert.deepEqual(gaps, [8, 12, 8, 12]);
});
