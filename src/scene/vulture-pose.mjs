import { Euler, MathUtils, Quaternion, Vector3 } from 'three';

const v = (x, y, z) => new Vector3(x, y, z);
const degrees = Math.PI / 180;
const turn = (pitch, yaw = 0, roll = 0) =>
  new Quaternion().setFromEuler(new Euler(pitch * degrees, yaw * degrees, roll * degrees, 'XYZ'));
const { clamp, lerp, smootherstep: ease } = MathUtils;

export const VULTURE_SCALE = 1.34;
const sides = [['L', 1], ['R', -1]];

// Authored holds between short changes of direction. Time is absolute, so
// seeking a film frame and holding the same pose run exactly the same code.
function curve(t, ...keys) {
  for (let i = 2; i < keys.length; i += 2) {
    if (t < keys[i]) return lerp(keys[i-1], keys[i+1], ease(t, keys[i-2], keys[i]));
  }
  return keys.at(-1);
}

function readClip(gltf, name) {
  const clip = gltf.animations.find(c => c.name === name);
  if (!clip) throw new Error('Missing flight clip ' + name);
  return clip.tracks.map(track => {
    const [key, prop] = track.name.split('.');
    const bone = gltf.scene.getObjectByName(key);
    const sampler = track.createInterpolant();
    const count = Math.round(60 * clip.duration) + 1;
    const frames = Array.from({length:count}, (_,i) => bone[prop].clone().fromArray(sampler.evaluate(i/60)));
    return { target:bone[prop], frames };
  });
}

// The original clips have abrupt changes of angular velocity. Average a
// symmetric window on the rotation sphere and always write held keys too.
function sample(tracks, phase) {
  for (const { target, frames } of tracks) {
    const time = phase * (frames.length - 1);
    const centre = Math.round(time);
    const key = frames[clamp(centre,0,frames.length-1)];
    let total = 0;
    target.set(0,0,0,0);
    for (let i=centre-15; i<=centre+15; i++) {
      const w = Math.exp(-((i-time)**2)/24);
      const current = frames[clamp(i,0,frames.length-1)];
      total += w;
      if (target.isQuaternion) {
        const s = key.dot(current) < 0 ? -w : w;
        target.x += current.x*s;
        target.y += current.y*s;
        target.z += current.z*s;
        target.w += current.w*s;
      } else target.addScaledVector(current,w);
    }
    if (target.isQuaternion) target.normalize();
    else target.divideScalar(total);
  }
}

const pos = bone => bone.getWorldPosition(new Vector3());
const rot = bone => bone.getWorldQuaternion(new Quaternion());
function orient(bone, q) {
  bone.quaternion.copy(rot(bone.parent).invert().multiply(q)).normalize();
}
function aim(bone, child, direction, basis) {
  const axis = child.position.clone().applyQuaternion(basis).normalize();
  orient(bone, new Quaternion().setFromUnitVectors(axis, direction.normalize()).multiply(basis));
}

function solveLeg(bones, basis, side, sign, ankle) {
  const leg = part => bones['Bip01_' + side + '_' + part];
  const thigh = leg('Thigh'), calf = leg('Calf'), hock = leg('HorseLink'), foot = leg('Foot');
  const hip = pos(thigh);
  const line = ankle.clone().sub(hip);
  const forward = v(0, 0, 1);
  // The knee leads the hock. Keep flexion in both joints even in the hop.
  const knee = line.clone().normalize().multiplyScalar(0.72).addScaledVector(forward, 0.67);
  knee.x += sign * 0.14;
  aim(thigh, calf, knee, basis.get(thigh));
  const delta = ankle.clone().sub(pos(calf));
  const a = hock.position.length(), b = foot.position.length();
  const d = clamp(delta.length(), 0.005, a + b - 0.0002);
  const along = (a*a + d*d - b*b) / (2*d);
  delta.normalize();
  const pole = v(0,0,-1).addScaledVector(delta, delta.z).normalize();
  const lower = delta.multiplyScalar(along).addScaledVector(pole, Math.sqrt(Math.max(0, a*a - along*along)));
  aim(calf, hock, lower, basis.get(calf));
  aim(hock, foot, ankle.clone().sub(pos(hock)), basis.get(hock));
  // Spread three toes and rotate the hallux back. Orient in the foot's
  // own landing frame so each claw keeps its authored roll.
  aim(foot, leg('Toe1'), v(sign * 0.004, -0.022, 0.040), basis.get(foot));
  for (let j = 0; j < 4; j++) {
    const toe = leg('Toe' + j), end = leg('Toe' + j + '1'), tip = leg('Toe' + j + 'Nub');
    const backwards = j === 3;
    const splay = [0.54, 0.095, -0.53, -0.15][j] * sign;
    const z = backwards ? -1 : 1;
    aim(toe, end, v(splay, ((j === 0 || j === 2 ? 0.015 : 0.020) + ankle.y - 0.045 - pos(toe).y) / end.position.length(), z), basis.get(toe));
    aim(end, tip, v(splay * 0.92, j === 0 ? -0.32 : j === 2 ? -0.25 : -0.19, z), basis.get(end));
  }
}

export class VulturePose {
  constructor(gltf, mesh) {
    this.root = gltf.scene;
    this.mesh = mesh;
    this.bones = Object.fromEntries(mesh.skeleton.bones.map(b => [b.name, b]));
    this.joints = mesh.skeleton.bones.map(b => ({
      b, p: b.position.clone(), q: b.quaternion.clone(), world: rot(b),
      airP: new Vector3(), airQ: new Quaternion(),
    }));
    this.bind = new Map(this.joints.map(j => [j.b, j.world]));
    this.landing = readClip(gltf, 'slow-to-land');
    this.flying = readClip(gltf, 'slow-fly');
    sample(this.landing, 0.72);
    this.stride = new Map(this.joints.map(({ b }) => [b, rot(b)]));
    this.reset();
    this.root.updateMatrixWorld(true);
  }

  reset() {
    for (const { b, p, q } of this.joints) {
      b.position.copy(p);
      b.quaternion.copy(q);
    }
  }

  // Pose in metres in the rig's own coordinates. Apply the final scale and
  // flight path afterwards, outside the IK hierarchy.
  set(t, blinkAt = Infinity, visit = {}) {
    const { bones, root } = this;
    root.position.set(0, 0, 0);
    root.scale.setScalar(1);
    root.quaternion.identity();
    this.reset();
    const step = (a,b) => ease(t,a,b);
    const bump = (a,b,c) => step(a,b) - step(b,c);
    const flight = 1 - step(0.68,1.36) + step(10.44,11.08);
    const wingAir = 1 - step(1.3,1.91) + step(10.1,10.77);
    const depart = t > 6;
    if (flight || wingAir) {
      if (depart) sample(this.flying, (t - 10.43) * 0.52);
      else sample(this.landing, 0.292 + 0.283 * (t - Math.max(0,t-1.24)**2 / 0.94));
      for (const j of this.joints) {
        j.airP.copy(j.b.position);
        j.airQ.copy(j.b.quaternion);
      }
      this.reset();
    }

    // A caught stare ends the inspection. Recoil, ruffle up, avert the
    // gaze and sneak a glance back before the goodbye bow.
    const since = t - blinkAt;
    const shy = ease(since,0,0.35)*(1-step(8.24,9.03));
    const fluster = shy * (1-ease(since,0.55,1.3));
    const peek = shy * ease(since,0.53,0.94);
    const breath = Math.sin((visit.clock ?? t) * 3.48);
    const hop = step(3.22,3.58);
    const stepL = step(8.53,8.95), stepR = step(8.91,9.34);
    const retreat = (stepL + stepR) / 2;
    const crouch = bump(1.39,1.68,2.11) + 0.65*bump(2.97,3.21,3.41) +
      0.67*bump(3.4,3.64,3.98) + bump(9.95,10.26,10.61);
    const bow = 0.89*bump(2.18,2.56,3.01) + 1.23*bump(8.96,9.39,9.92);
    const rest = visit.rest ?? 0;
    const lean = (step(4.76,5.65) - step(7.92,8.73)) * (1 - 0.96*rest);
    const peck = bump(7.18,7.49,7.89)*(1-shy);
    const puff = 0.7*bump(1.46,1.82,2.55) + 0.43*bump(4.3,4.66,5.32) +
      0.72*bump(7.45,7.90,8.65) + fluster;
    const fold = step(1.86,2.69) - step(9.53,10.33);
    const rock = bump(8.38,8.68,9.02) - bump(8.86,9.13,9.47);
    const x = -0.026 * rock + 0.003*Math.sin(t*2.4);
    const y = 0.253 - 0.047*crouch - 0.039*lean - 0.013*bow - 0.005*peck + 0.004*breath;
    const z = 0.024 + 0.032*lean + 0.065*peck - 0.02*fluster;
    bones.Hips.position.copy(bones.Hips.parent.worldToLocal(v(x,y,z)));
    const set = (name, q) => {
      const b = bones[name];
      orient(b, q.multiply(this.bind.get(b)));
    };

    const pitch = -48 + 45*lean + 12*bow + 8*peck + 4*crouch - 10*fluster - 4*peek;
    set('Bip01_Pelvis', turn(pitch + 2, 0, 1.5*rock));
    set('Bip01_Spine', turn(pitch + 1, 0, 1.5*rock));
    set('Bip01_Spine1', turn(pitch + 0.7*breath));
    set('Bip01_Spine2', turn(pitch - 1.5 - 0.5*breath));
    set('BN_Tai_01', turn(pitch + 18));
    for (const [side, sign] of sides) {
      set('BN_Tai_' + side + '_01', turn(pitch + 20, sign*9));
      const wing = 'BN_Wing_' + side + '_01';
      set(wing, turn(pitch + 0.7*breath).multiply(
        turn(-90*fold, 0, sign * (lerp(-61, 21, fold) - fold*(0.35*breath+1.8*puff)))));
      const back = side === 'L' ? stepL : stepR;
      const lift = side === 'L' ? bump(8.53,8.74,8.95) : bump(8.91,9.12,9.34);
      solveLeg(bones, this.stride, side, sign,
        v(sign * 0.095, 0.045 + 0.043*lift, 0.043 + sign*0.009 - 0.109*(back-retreat)));
    }

    const attention = curve(t, 1.55,0, 2.14,-7, 2.84,-7, 3.16,32, 3.8,32,
      4.11,52, 4.39,52, 4.77,-43, 5.7,-43, 6,-62, 6.29,-62,
      6.69,52, 7.01,52, 7.36,9, 7.63,9, 7.99,36, 8.36,36,
      8.71,-12, 9.47,-12, 9.89,22, 10.35,24);
    const yaw = lerp(lerp(attention, 12*Math.sin(visit.clock ?? t), rest), -68+31*peek, shy);
    const cock = curve(t, 2,0, 3.13,-6, 3.85,-6, 4.13,-20, 4.43,-20,
      4.77,11, 5.65,11, 6.02,22, 6.32,22, 6.66,-14, 7,-14,
      7.39,1, 7.62,1, 8.04,-9, 8.66,0, 9.99,0);
    const tilt = lerp(-cock,-8+4*peek,shy);
    const neck = -64 + 93*lean + 40*bow + 17*peck - 16*fluster + 5*peek;
    set('Bip01_Neck', turn(neck + 13, 0.05*yaw));
    set('Bip01_Neck1', turn(neck - 9, 0.105*yaw, tilt*0.23));
    set('Bip01_Neck2', turn(neck - 25, 0.24*yaw, tilt*0.44));
    const headPitch = 18 + 19*lean + 27*bow - 11*peck + 18*fluster + 12*peek;
    set('Bip01_Head', turn(headPitch, yaw, tilt));
    // Counter the chest's vertical movement to keep the gaze fixed between cuts.
    const head = bones.Bip01_Head;
    const offset = v(-0.003*Math.sin(t*2.4), -0.004*breath,0);
    head.position.add(offset.applyQuaternion(rot(head.parent).invert()));
    set('BN_Jaw', turn(headPitch,yaw,tilt).multiply(turn(
      -7 + 5*bump(2.67,2.87,3.19) + 4*bump(6.6,6.96,7.36)*(1-shy) + 6*fluster)));

    for (const j of this.joints) {
      const weight = j.b.name.startsWith('BN_Wing_') ? wingAir : flight;
      if (!weight) continue;
      j.b.position.lerp(j.airP, weight);
      j.b.quaternion.slerp(j.airQ, weight);
    }
    const approach = 1 - step(-0.36,1.36);
    const takeoff = Math.max(0, t-10.31);
    const lift = 0.078*bump(3.16,3.39,3.65);
    root.scale.setScalar(VULTURE_SCALE);
    root.position.set(0.32*approach + 0.95*takeoff*takeoff, 1.04*approach + 0.86*(1-step(0.59,1.37)) + lift +
      1.65*takeoff*step(10.31,10.86), -3.2*approach + 0.29*hop - 0.109*VULTURE_SCALE*retreat +
      0.72*takeoff*takeoff);
    root.rotation.y = -0.18*approach + 1.22*step(10.38,11.32);
    root.updateMatrixWorld(true);
    this.state = { fold, flight, wingAir, lean, puff, fluster, peck, yaw, tilt, bow,
      lid: Math.max(bump(2.38,2.54,2.73), bump(5.07,5.2,5.36), bump(9.23,9.4,9.63), shy*(1-ease(since,0.58,0.85)), 0.48*peek),
      membrane: (visit.membrane ?? (bump(6.024,6.128,6.276) + bump(7.45,7.57,7.73)))*(1-shy),
      glance: 0.11 * Math.sin(0.59*t) + 0.19*bump(4.11,4.38,4.7) - 0.14*bump(6.04,6.3,6.55) };
    return this.state;
  }
}
