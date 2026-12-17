// Sound contact times from the eagle's own clips, on the visit's clip clock:
// wing downstrokes (top of each wrist stroke), the landing touchdown, the hop's
// take-off and touchdown, and the downstrokes of the caught attack (age clock).
//   node scripts/eagle/sound-contacts.mjs   (writes src/scene/eagle-sound-contacts.json)
import fs from 'node:fs';
import * as T from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { eagleActor } from './actor.mjs';

// Geometry and joints only, as in contact.mjs.
const file = fs.readFileSync('assets/own/eagle.glb');
const n = file.readUInt32LE(12);
const doc = JSON.parse(file.subarray(20, 20 + n));
doc.images = []; doc.textures = [];
doc.materials.forEach(m => { delete m.normalTexture; delete m.pbrMetallicRoughness.baseColorTexture; });
file.fill(32, 20, 20 + n);
file.write(JSON.stringify(doc), 20);
const gltf = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.length), '');
const actor = eagleActor(gltf, {});
const { bones } = actor.motion;
const v = new T.Vector3(), r = new T.Vector3();
const HZ = 120;

function track(times, set) {
  return times.map(t => {
    set(t);
    actor.root.updateMatrixWorld(true);
    r.setFromMatrixPosition(bones.Spine3.matrixWorld);
    const wrist = (bones.Wrist_L.getWorldPosition(v).y + bones.Wrist_R.getWorldPosition(new T.Vector3()).y) / 2 - r.y;
    const toe = Math.min(bones.Toe2_L.getWorldPosition(v).y, bones.Toe2_R.getWorldPosition(new T.Vector3()).y);
    return { t, wrist, toe };
  });
}
// Top of each wrist stroke with at least `rise` metres of travel on both sides.
function downstrokes(rows, rise = 0.04) {
  const out = [];
  for (let i = 1; i < rows.length - 1; i++) {
    const w = rows[i].wrist;
    if (w < rows[i - 1].wrist || w < rows[i + 1].wrist) continue;
    const span = Math.round(0.25 * HZ);
    const before = Math.min(...rows.slice(Math.max(0, i - span), i).map(x => x.wrist));
    const after = Math.min(...rows.slice(i + 1, i + 1 + span).map(x => x.wrist));
    if (w - before > rise && w - after > rise) out.push(+rows[i].t.toFixed(3));
  }
  return out;
}
const round = x => +x.toFixed(3);
const visit = track(Array.from({ length: 12 * HZ }, (_, i) => i / HZ), t => actor.set(t));
const ground = Math.min(...visit.filter(x => x.t > 2 && x.t < 3).map(x => x.toe));
const down = x => x.toe < ground + 0.006, up = x => x.toe > ground + 0.03;
const land = visit.find(x => x.t > 0.3 && down(x)).t;
const hopUp = visit.find(x => x.t > 3 && up(x)).t;
const hopDown = visit.find(x => x.t > hopUp && down(x)).t;
const takeOff = visit.find(x => x.t > 9.7 && up(x)).t;
const attack = track(Array.from({ length: 1.6 * HZ }, (_, i) => i / HZ), age => actor.set(6.2, 6.2 - age));
const out = {
  note: 'Eagle sound contacts from scripts/eagle/sound-contacts.mjs. Visit times are on the visit clip clock; attack times are seconds after the caught verdict.',
  wingBeats: downstrokes(visit),
  land: round(land), hopUp: round(hopUp), hopDown: round(hopDown), takeOff: round(takeOff),
  attackBeats: downstrokes(attack, 0.03),
  peck: round(actor.peckTime),
};
fs.writeFileSync('src/scene/eagle-sound-contacts.json', JSON.stringify(out, null, 1) + '\n');
console.log(out);
actor.dispose();
