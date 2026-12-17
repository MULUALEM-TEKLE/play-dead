/**
 * The whole bear round with our own brown bear (default `pnpm start` when
 * assets/own/bear.glb is present).
 *
 * Same scene interface as the felt TheatreStage:
 *   load(options), update(dtSec, snapshot), resize(w, h), dispose(),
 *   heartbeatGlow, drainCues()
 *
 * The bear is loaded and dressed by BearCloseScene (fur, eyes, skin). This
 * class only adds the round: a fixed player eye lying in the snow, a director
 * that maps each game phase to the bear clips, small live layers (breath,
 * eyes, lids, brows, ears, nostrils, head aim) and sound cues. It never reads
 * a signal that is not in the snapshot, and it never judges anything.
 */

import * as THREE from 'three';
import { BearCloseScene } from './bear-close-scene.mjs';
import { ROUND_PHASES as P, isPulseReadingValid } from '../game/bear-round.mjs';
import { BEAR_ATTACK_SEC } from '../game/attack.mjs';
import WALK_CONTACTS from './bear-walk-contacts.json' with { type: 'json' };

import { buildCoat } from './winter-coat.mjs';
import { riverPlace } from './river-place.mjs';
import { createVulture } from './vulture-scene.mjs';
import { VisitDirector } from './vulture-visit.mjs';

const WALK_START_SEC = 2.6;
const EYE = new THREE.Vector3(-0.135, 0.223, 1.206);
const IDLE_GAZE = new THREE.Vector3(1.7, 2.9, -2.35);
const PAW_SINK = 0.045; // a planted paw sinks 4.5 cm into the powder
const EXIT_FADE = 0.6;
const STOP_FRAME = 31.5;
const PAW_AXIS = new THREE.Vector3(1, 0, 0);
// Integrate a linear acceleration up to the authored walking speed.
function exitTravel(t) {
  return t < EXIT_FADE ? t * t / (2 * EXIT_FADE) : t - EXIT_FADE / 2;
}

const TRAIL_HALF_WIDTH = 1.3; // keep the walk-off on the printable strip

export const REAL_BEAR_TIMING = Object.freeze({
  valleySec: 9,
  approachSec: 23,
  victoryDepartSec: 6.3,
  failOffendedSec: BEAR_ATTACK_SEC, // the attack clip plays, then the card.
});

const PLAYER_LIDS_VERTEX = /* glsl */ `
varying vec2 vP;
void main() {
  vP = position.xy;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const PLAYER_LIDS_FRAGMENT = /* glsl */ `
uniform float uClose;
uniform float uAspect;
varying vec2 vP;
void main() {
  float x = vP.x;
  float arch = 1.0 - x * x;
  float top = 1.14 - uClose * (0.56 + 0.22 * arch);
  float bottom = -1.13 + uClose * (0.30 + 0.16 * arch);
  float aTop = smoothstep(top - 0.21, top + 0.10, vP.y);
  float aBottom = 1.0 - smoothstep(bottom - 0.03, bottom + 0.18, vP.y);
  // A soft, constant edge darkening: the cheek and brow of the player.
  vec2 q = vec2(vP.x * uAspect * 0.56, vP.y);
  float vig = smoothstep(0.95, 1.65, length(q)) * 0.42;
  float a = max(max(aTop, aBottom), vig);
  gl_FragColor = vec4(0.035, 0.024, 0.022, a);
}`;

function seeded(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function approach(current, target, rate, dt) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export class BearRoundScene extends BearCloseScene {
  constructor(canvas) {
    super(canvas);
    this.heartbeatGlow = 0;
    this._roundReady = false;
    this._cues = [];
    this._snap = null;
  }

  async load(options = {}) {
    const res = await super.load({ ...options, environment: (...args) => riverPlace(this,EYE,...args) });
    if (!res.ok) return res;
    const clips = ['walk', 'look', 'leanIn', 'sniff', 'earToChest', 'offended', 'leave', 'breathe'];
    if (!this.rig.profile.paws || clips.some(key => !this.rig.clips[key])) {
      return { ok: false, reason: 'The game rig or one of its clips is missing.' };
    }
    if (options.visit) {
      try {
        const actor = await createVulture(options.visit,this.sharedUniforms);
        this.scene.add(actor.root);
        this.visit = new VisitDirector(actor,this);
      } catch {
        console.warn('Skipping unreadable local vulture.');
      }
    }
    this._initRound();
    // Warm both skeletons, the sun depth pass, effects and the river
    // before enabling the start check. No asset I/O during the visit.
    this.bearRigRoot.visible = true;
    this.bearRigRoot.position.set(0,0,0);
    if (this.visit) {
      this.visit.actor.set(3.1);
      this.visit.actor.root.visible = true;
    }
    this.camera.lookAt(0,0.58,0);
    this.env.emitNostrilPuff(new THREE.Vector3(0,0.5,0), new THREE.Vector3(0,1,0), 0.5);
    this.env.update(0.06,0,this.camera,1,1080);
    this.env.draw(0,null,false);
    this.camera.lookAt(0,0.06,0.66);
    this.env.draw(0,null,true);
    this._resetBearFar(false);
    this.env.draw(0,0,false);
    return res;
  }

  _initRound() {
    const rig = this.rig;
    this._restoreRestBones();
    this.bearRigRoot.position.set(0, 0, 0);
    this._paws = rig.profile.paws.map(name => {
      const bone = rig.boneMap.get(name);
      const mark = bone.getWorldPosition(new THREE.Vector3());
      const hind = name.startsWith('Hind');
      return {
        bone, mark, hind, down: true, restY: mark.y, left: name.endsWith('_L'),
        swing: hind ? [-1.01, -0.56] : [-0.77, -0.3],
      };
    });
    this._contacts = rig.profile.paws.map(name => WALK_CONTACTS.contacts.find(c => c.paw === name));
    this._plantTurn = new THREE.Quaternion();
    this._plantParent = new THREE.Quaternion();
    this._plantPaw = new THREE.Quaternion();
    const cycle = rig.clips.walk.duration;
    this.walkSec = (9 + STOP_FRAME / WALK_CONTACTS.frames) * cycle;
    this.walkSpeed = rig.profile.clips.walkSpeedMps;
    this.walkDistance = this.walkSec * this.walkSpeed;
    this.poseSampler.play('walk', 0);
    this.poseSampler.sample(this.walkSec, 0, true);
    for (const [i, p] of this._paws.entries()) {
      const { fps, frames } = WALK_CONTACTS;
      const { liftoffFrame, touchdownFrame } = this._contacts[i];
      const swing = (touchdownFrame - liftoffFrame + frames) % frames;
      p.liftAt = -((STOP_FRAME - liftoffFrame + frames) % frames) / fps;
      p.startZ = p.mark.z + this.walkSpeed * (p.liftAt - (frames - swing) / (2 * fps));
      p.landingZ = p.bone.getWorldPosition(this._tmpA).z;
    }
    this._nostrilRestX = this._restBonePos.get(rig.bones.nostrilLeft.name).x;

    this._buildPlayer();
    const shadow = this.sunLight.shadow;
    shadow.mapSize.set(1024, 1024);
    shadow.map?.dispose();
    shadow.map = null;
    shadow.normalBias = 0.003;
    shadow.bias = -0.00015;
    this.sunOffset = this.sunLight.position.clone().sub(this.sunLight.target.position);
    this.sunLight.target.position.set(0, 0.4, -0.28);
    this.sunLight.position.copy(this.sunLight.target.position).add(this.sunOffset);
    this.camera.fov = 58;
    this.camera.near = 0.03;
    this.camera.updateProjectionMatrix();
    this.poseState.focusDist = 0.6;
    this.state = {
      blinkDur: 0.22, nextBlink: 2.4,
      saccadeT: 0, saccade: new THREE.Vector2(), saccadeNow: new THREE.Vector2(),
      gaze: new THREE.Vector3(), gazeVel: new THREE.Vector3(),
      pulseClock: 0, breathClock: 0,
    };
    this.rand = seeded(4242);
    this._phase = null;
    this._fired = new Set();
    this._resetBearFar(false);
    this._roundReady = true;
    this.renderer.compile(this.scene, this.camera);
  }

  _buildPlayer() {
    this.jacket = buildCoat(this.scene,this.disposables);

    this.lidUniforms = { uClose: { value: 0 }, uAspect: { value: this.camera.aspect } };
    const lidMat = new THREE.ShaderMaterial({
      vertexShader: PLAYER_LIDS_VERTEX,
      fragmentShader: PLAYER_LIDS_FRAGMENT,
      uniforms: this.lidUniforms,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      fog: false,
    });
    const lids = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lidMat);
    lids.frustumCulled = false;
    lids.renderOrder = 1000;
    this.scene.add(lids);
    this.disposables.push(lidMat, lids.geometry);
  }

  resize(width, height, pixelRatio) {
    super.resize(width, height, pixelRatio);
    this.env?.valley?.resize(width,height);
    if (this.lidUniforms) this.lidUniforms.uAspect.value = width / height;
  }

  drainCues() {
    if (!this._cues.length) return this._cues;
    const out = this._cues;
    this._cues = [];
    return out;
  }

  update(dtSec = 1 / 60, snapshot = null, draw = true) {
    if (!this.loaded || this.disposed) return;
    this._snap = snapshot;
    const dt = THREE.MathUtils.clamp(dtSec, 0.001, 0.1);
    this._stepSimulation(dt, draw);
  }

  stepFixed(dtSec, snapshot = this._snap) {
    this.update(dtSec, snapshot);
  }

  // The game clock stops on a weak signal. Sampling from phase time keeps the
  // walk, the root, the sniff and the paused pose on that same clock.
  _sample(key, seconds, elapsed = seconds, fade = 0.4, loop = false) {
    const pose = this.poseSampler;
    if (key !== pose.key) {
      pose.play(key, fade);
      if (fade) this._cue('fur', { gain: 0.7, len: Math.min(1.3, 2 * fade) });
    }
    pose.sample(seconds, elapsed, loop);
  }

  _resetBearFar(visible) {
    this.visit?.reset();
    this.env.trail.reset();
    this.camera.fov = 58;
    this.camera.updateProjectionMatrix();
    this.bearRigRoot.visible = visible;
    this.bearRigRoot.position.set(0, 0, -this.walkDistance);
    this.bearRigRoot.rotation.y = 0;
    this._off = null;
    this._walkPrevT = null;
    this._walked = 0;
    this.sharedUniforms.uSnowSkin.value.setScalar(0);
    this._setCoatDensity(this.walkDistance);
    this.poseSampler.play('walk', 0);
    this.poseSampler.sample(0);
    this.env.resetSteam();
    this._cues.length = 0;
    for (const p of this._paws) p.down = true;
    for (const v of this.env.pawContacts || []) v.y = 5;
    Object.assign(this.state, {
      sniffW: 0, sniffTime: 0, aimW: 0, stare: 0, alert: 0, bored: 0, browKick: 0,
      oneEar: -1, blinkT: -1, gazeW: 0, playerLid: 0, huff: 0,
      lastExhaling: false, playerSteam: 0, steamCooldown: 0, exhale: false,
    });
    this.state.gaze.copy(EYE).add(IDLE_GAZE);
    this.state.gazeVel.set(0, 0, 0);
    this.camera.position.copy(EYE);
    this.camera.lookAt(this.state.gaze);
  }

  _enterPhase(phase) {
    const s = this.state;
    this._fired.clear();
    s.sniffTarget = 0;
    s.stareTarget = 0;
    s.lookAway = false;
    s.aimTarget = 0;
    if ([P.CONSENT, P.START_CHECK, P.TUNE_WARMUP, P.VALLEY, P.APPROACH].includes(phase)) {
      this._resetBearFar(phase === P.APPROACH);
      return;
    }
    if (phase === 'rest') return; // the bear walks off while the view lifts
    if (this._snap.visiting) {
      this.bearRigRoot.visible = false;
      for (const p of this.env.pawContacts) p.y = 5;
      if (phase === P.REST) this.env.resetSteam();
      return;
    }
    this.bearRigRoot.visible = true;
    if (!this._off) this.bearRigRoot.position.z = 0;
    s.gazeW = phase === P.RESULT && (this.baseKey === 'leave' || this._off) ? 0 : 1;
    if (phase === P.SNIFF_1 || phase === P.SNIFF_2) {
      s.sniffTime = 0;
      s.sniffWasOpen = false;
      s.sniffTarget = 1;
    }
    if (phase === P.FAIL_OFFENDED) {
      s.browKick = 1;
    }
    // A practice jump has no walk or previous lean to blend from.
    this._practiceStart = this._snap.practicePart && this._snap.roundElapsed < 0.2;
    if (this._practiceStart) {
      this.visit?.reset();
      this.env.trail.reset();
      this.camera.fov = 58;
      this.camera.updateProjectionMatrix();
      this.env.resetSteam();
      this.bearRigRoot.rotation.y = 0;
      this._off = null;
      this.poseSampler.play('leanIn', 0);
      this.poseSampler.sample(0);
      s.gaze.set(0, 0.66, 0.5);
      s.gazeVel.set(0, 0, 0);
    }
  }

  _once(key, cond, fn) {
    if (!cond || this._fired.has(key)) return;
    this._fired.add(key);
    fn();
  }

  _runPhase(phase, t) {
    const s = this.state;
    const clips = this.poseSampler.clips;
    const lean = clips.leanIn.duration;
    switch (phase) {
      case P.APPROACH: {
        const walk = THREE.MathUtils.clamp(t - WALK_START_SEC, 0, this.walkSec);
        const look = t - WALK_START_SEC - this.walkSec;
        s.gazeW = THREE.MathUtils.smoothstep(t, 3.3, 6.0);
        this.bearRigRoot.position.z = (walk - this.walkSec) * this.walkSpeed;
        this._once('settle-rustle', t >= 0.3, () => this._cues.push({ type: 'rustle', gain: 0.8 }));
        this._once('far-growl', t >= WALK_START_SEC + 1.5, () => this._cue('growl', { gain: 0.9 }));
        this._once('stop-crunch', look >= 0, () => this._cue('crunch'));
        this._once('lean-snort', look >= clips.look.duration, () => this._cue('snort'));
        if (look < 0) {
          this._sample('walk', walk, walk, 0, true);
          this._plantLastStride(walk - this.walkSec);
        } else if (look < clips.look.duration) {
          this._sample('look', look, look, 0.48);
          this._plantLastStride(look);
          s.aimTarget = 0.45;
        } else {
          this._sample('leanIn', look - clips.look.duration);
          s.aimTarget = 0.7;
        }
        break;
      }
      case P.SNIFF_1_WARN:
      case P.SNIFF_2_WARN:
        this._sample('leanIn', this._practiceStart ? t * 2.1 : lean, t);
        s.aimTarget = 0.7;
        break;
      case P.SNIFF_1:
      case P.SNIFF_2:
        this._sample('leanIn', lean, lean);
        s.sniffTime = t;
        s.aimTarget = 0.8;
        if (phase === P.SNIFF_1) this._once('sniff-snort', t >= 2.6, () => this._cue('snort', { gain: 0.8 }));
        if (phase === P.SNIFF_2) {
          if (t >= 3) { s.sniffTarget = 0; s.stareTarget = 1; s.aimTarget = 1; }
          this._once('stare-growl', t >= 3.2, () => this._cue('growl', { gain: 0.7 }));
          this._once('slow-blink', t >= 4.1, () => {
            s.blinkT = 0; s.blinkDur = 0.95; s.nextBlink = 4;
          });
          this._once('one-ear', t >= 5.3, () => { s.oneEar = 0; });
        }
        break;
      case P.BREATHE_PAUSE_1:
        // Recoil in polite surprise at the first free breath. Settle back
        // into the exact first frame of the listening clip before the check.
        if (t < 2.4) this._sample('leanIn', lean - Math.max(0, t - 0.25) * 1.25, lean);
        else if (t < 3.4) this._sample('breathe', t - 2.4);
        else this._sample('leanIn', t - 3.4);
        s.aimTarget = t < 3 ? 0.65 : 0;
        this._once('recoil-huff', t >= 0.3, () => this._cue('huff', { gain: 0.7 }));
        this._once('recoil-crunch', t >= 0.5, () => this._cue('crunch', { gain: 0.8 }));
        this._once('free-rustle', t >= 0.9, () => this._cues.push({ type: 'rustle', gain: 0.6 }));
        break;
      case P.CHEST_LISTEN_WARN:
        if (this._practiceStart) this._sample('leanIn', t * 2, t);
        else this._sample('earToChest', t);
        break;
      case P.CHEST_LISTEN:
        this._sample('earToChest', t + (this._snap.practicePart === 2 ? 0 : 1.4), t);
        s.lookAway = this._snap.waitingForPulse;
        // The bear's chest rumbles while it listens to yours.
        this._once('rumble' + Math.floor(t / 4.2), true, () => this._cue('rumble'));
        if (s.lookAway) {
          this._once('listening', true, () => { s.oneEar = 0; s.browKick = 1; });
          s.aimTarget = 0.62;
        }
        break;
      case P.BREATHE_PAUSE_2:
        // Pretend to leave. One last suspicious look, then back to the nose.
        this._once('pause-growl', t >= 1.2, () => this._cue('growl', { gain: 0.8 }));
        this._once('pause-rustle', t >= 0.9, () => this._cues.push({ type: 'rustle', gain: 0.6 }));
        if (t < 3.5) this._sample('breathe', t, t, 0.9);
        else this._sample('leanIn', (t - 3.5) * 1.32);
        s.lookAway = t > 1.05 && t < 3.18;
        s.aimTarget = 0.7;
        this._once('double-take', t >= 3.18, () => {
          s.browKick = 1;
          this._cue('fur', { gain: 0.55, len: 0.4 });
        });
        break;
      case P.VICTORY_DEPART:
      case P.FAIL_OFFENDED: {
        // Stand up before the authored steps begin. Leave bakes its own travel.
        const failed = phase === P.FAIL_OFFENDED;
        const leaveEnd = 0.9 + clips.leave.duration;
        this._once('bored-grunt', !failed && t >= 1.0, () => this._cue('grunt'));
        if (!failed && t >= leaveEnd) {
          this._walkOff(t - leaveEnd);
          break;
        }
        if (failed && this.poseSampler.clips.attack) {
          // Caught: rear, roar and swipe the right forepaw across the lens.
          this._sample('attack', t, t, 0.25);
          s.aimTarget = 0.75;
          s.stareTarget = 1;
          break;
        }
        const ct = Math.max(0, t - 0.9);
        this._sample(failed ? 'offended' : 'leave', ct, t, 0.9);
        if (failed) {
          s.aimTarget = 0.75;
          s.stareTarget = 1;
          this._once('huff', ct >= 3.08, () => {
            s.huff = 0.45;
            s.browKick = -1;
            this._cue('huff');
          });
        }
        break;
      }
      case 'rest':
        // Follow the bear toward the trees, then lift the view to the sky.
        this._walkOff(this._departWalk() + t);
        s.gazeW = 1 - THREE.MathUtils.smootherstep(t, 2.4, 5.2);
        this._once('eagle-wing', t >= 4.3, () => this._cues.push({ type: 'wing', pan: -0.5, gain: 0.5, dist: 8 }));
        this._once('eagle-glide', t >= 4.9, () => this._cues.push({ type: 'glide', pan: -0.3, dist: 5 }));
        break;
      case P.RESULT:
        if (this._off) {
          this._walkOff(this._departWalk() + t);
          break;
        }
        this._sample(this.baseKey, clips[this.baseKey].duration);
        if (this.baseKey === 'offended' || this.baseKey === 'attack') { s.aimTarget = 0.75; s.stareTarget = 1; }
        break;
      default:
        this._sample('walk', 0);
    }
  }

  get baseKey() { return this.poseSampler.key; }

  _departWalk() {
    return REAL_BEAR_TIMING.victoryDepartSec - 0.9 - this.poseSampler.clips.leave.duration;
  }

  // After leave: the walk loop carries the bear away along its own heading.
  // The first frame lines the walk up under the leave pose and re-expresses
  // the fade's start pose in the new root, so nothing pops.
  _walkOff(w) {
    const root = this.bearRigRoot;
    if (!this._off) {
      root.updateMatrixWorld(true);
      const pelvis = this.rig.bones.pelvis.getWorldPosition(new THREE.Vector3());
      const head = this.rig.bones.head.getWorldPosition(new THREE.Vector3());
      let yaw = Math.atan2(head.x - pelvis.x, head.z - pelvis.z);
      // Bend the heading toward the trees (-z) so ~6 m of walk stays on the strip.
      const room = (TRAIL_HALF_WIDTH - Math.abs(pelvis.x)) / 6;
      const side = Math.sin(yaw);
      if (Math.abs(side) > Math.max(0, room)) yaw = Math.atan2(Math.sign(side) * Math.max(0, room), -1);
      const tops = this.poseSampler.joints.filter(j => !j.bone.parent?.isBone);
      const before = tops.map(j => j.bone.parent.matrixWorld.clone());
      // Leave ends in four-foot stance. Begin with the left hind lift,
      // retaining each footprint and its heading until that leg's swing.
      const { frames, fps } = WALK_CONTACTS;
      const startFrame = this._contacts.find(c => c.paw === 'HindPaw_L').liftoffFrame;
      const phase = startFrame / fps;
      const plants = this._paws.map((p, i) => {
        const c = this._contacts[i];
        const delay = (c.liftoffFrame - startFrame + frames) % frames / fps;
        const swing = (c.touchdownFrame - c.liftoffFrame + frames) % frames / fps;
        const start = p.bone.getWorldPosition(new THREE.Vector3());
        start.y = p.restY; // terrain offset is reapplied by _groundPose
        return { start, rotation: p.bone.getWorldQuaternion(new THREE.Quaternion()),
          delay, land: delay + swing, reach: this.walkSpeed * (frames / fps - swing) / 2 };
      });
      this.poseSampler.play('walk', EXIT_FADE);
      this.poseSampler.sample(phase, EXIT_FADE, true);
      this.poseSampler.fade = EXIT_FADE;
      root.position.set(0, root.position.y, 0);
      root.rotation.y = yaw;
      root.updateMatrixWorld(true);
      const walkPelvis = this.rig.bones.pelvis.getWorldPosition(new THREE.Vector3());
      root.position.x = pelvis.x - walkPelvis.x;
      root.position.z = pelvis.z - walkPelvis.z;
      root.updateMatrixWorld(true);
      const m = new THREE.Matrix4();
      tops.forEach((j, i) => {
        m.compose(j.fromPos, j.fromRot, j.bone.scale)
          .premultiply(before[i]).premultiply(j.bone.parent.matrixWorld.clone().invert());
        m.decompose(j.fromPos, j.fromRot, new THREE.Vector3());
      });
      const dir = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      for (const [i, plant] of plants.entries()) {
        plant.end = this._paws[i].mark.clone().applyQuaternion(root.quaternion).add(root.position)
          .addScaledVector(dir, plant.reach + exitTravel(plant.land) * this.walkSpeed);
      }
      this._off = { start: root.position.clone(), dir, phase, plants };
    }
    const { start, dir, phase, plants } = this._off;
    root.position.copy(start).addScaledVector(dir, exitTravel(w) * this.walkSpeed);
    this._sample('walk', phase + w, w, EXIT_FADE, true);
    for (let i = 0; i < plants.length; i++) {
      const plant = plants[i];
      if (w >= plant.land) continue;
      const p = this._paws[i];
      const swing = Math.max(0, (w - plant.delay) / (plant.land - plant.delay));
      const u = THREE.MathUtils.smootherstep(swing, 0, 1);
      const target = this._tmpB.lerpVectors(plant.start, plant.end, u);
      target.y += (p.hind ? 0.048 : 0.057) * Math.sin(Math.PI * swing) ** 2;
      this._plantPaw.slerpQuaternions(plant.rotation, root.quaternion, u);
      this._placePaw(p, target, this._plantPaw);
      p.down = w < plant.delay;
    }
  }

  // The swiping paw in screen units (0..1, y down). The hit is the frame the
  // paw crosses the middle of the lens; the overlay tears the claw marks there.
  _trackSwipe() {
    if (this.baseKey !== 'attack' || this._phase !== P.FAIL_OFFENDED) {
      this._swipe = null;
      return;
    }
    const sw = this._swipe ??= { path: [], hit: false, paw: null };
    const v = this.rig.boneMap.get('ForeToe_R').getWorldPosition(this._tmpK).project(this.camera);
    const on = Math.abs(v.x) < 1 && Math.abs(v.y) < 1 && v.z < 1;
    sw.paw = on ? [(v.x + 1) / 2, (1 - v.y) / 2] : null;
    if (!on || sw.hit) return;
    sw.path.push(sw.paw);
    if (sw.path.length > 1 && Math.sign(sw.paw[0] - 0.5) !== Math.sign(sw.path[0][0] - 0.5)) sw.hit = true;
  }

  // Null without the attack clip (the overlay then draws its own paw).
  get attackSwipe() {
    if (!this.poseSampler?.clips.attack) return null;
    const sw = this._swipe;
    return sw?.hit ? { hit: true, from: sw.path[0], at: sw.path.at(-1), prev: sw.path.at(-2), paw: sw.paw } : { hit: false };
  }

  // At frame 31.5 the two right paws are airborne. Shorten the last left
  // strides while each paw is in the air, then pin them at their standing
  // marks while the other two land. Rotate the limb from its upper joint,
  // preserving paw orientation and taking up reach at the sliding shoulder.
  _plantLastStride(relative) {
    if (relative >= 0.48) return;
    for (const p of this._paws) {
      if (relative < p.liftAt) continue;
      const target = this._tmpB.copy(p.mark);
      if (p.left) {
        if (relative < 0) {
          const u = THREE.MathUtils.smoothstep(relative, ...p.swing);
          target.copy(p.bone.getWorldPosition(this._tmpA));
          target.z += (p.mark.z - p.landingZ) * u;
        }
        p.bone.getWorldQuaternion(this._plantPaw);
      } else {
        // The sampler blends uncorrected poses. Carry this entire swing
        // across the walk/look boundary or the ankle snaps back on frame one.
        const u = THREE.MathUtils.clamp((relative - p.liftAt) / ((p.hind ? .24 : .46) - p.liftAt), 0, 1);
        const travel = Math.min(1, u / .8);
        const arc = Math.sin(Math.PI * travel) ** 2;
        target.z = THREE.MathUtils.lerp(p.startZ, p.mark.z, THREE.MathUtils.smootherstep(travel, 0, 1));
        target.x -= .016 * arc;
        target.y += (p.hind ? .048 : .057) * Math.sin(Math.PI * u) ** 2;
        const pitch = (p.hind ? 7 : 10) * arc * Math.cos(Math.PI * travel);
        this._plantPaw.setFromAxisAngle(PAW_AXIS, THREE.MathUtils.degToRad(pitch));
      }
      this._placePaw(p, target, this._plantPaw);
    }
  }

  _placePaw(p, target, rotation) {
    const upper = p.bone.parent.parent;
    const pivot = upper.getWorldPosition(this._tmpC);
    const q = upper.parent.getWorldQuaternion(this._plantParent).invert();
    const a = p.bone.getWorldPosition(this._tmpA).sub(pivot).applyQuaternion(q);
    const reach = a.length();
    const b = target.sub(pivot).applyQuaternion(q);
    const turn = this._plantTurn.setFromUnitVectors(a.normalize(), this._tmpD.copy(b).normalize());
    upper.position.addScaledVector(b, 1 - reach / b.length());
    upper.quaternion.premultiply(turn);
    p.bone.parent.getWorldQuaternion(q);
    p.bone.quaternion.copy(q.invert().multiply(rotation));
  }

  _cue(type, params = {}) {
    let dist = 1;
    let pan = 0;
    if (this.rig?.bones.head && this.camera) {
      const head = this.rig.bones.head.getWorldPosition(this._tmpA);
      dist = head.distanceTo(this.camera.position);
      const right = this._tmpB.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
      pan = THREE.MathUtils.clamp(head.sub(this.camera.position).normalize().dot(right), -1, 1);
    }
    this._cues.push({ type, dist, pan, ...params });
  }

  // ------------------------------------------------------------ the frame

  _stepSimulation(dt, renderAfter = true) {
    if (!this._roundReady) {
      super._stepSimulation(dt, renderAfter);
      return;
    }
    const s = this.state;
    const snap = this._snap;
    this.time += dt;
    this.sharedUniforms.uTime.value = this.time;
    const t = this.time;

    const phase = snap?.phase ?? P.CONSENT;
    if (phase !== this._phase || snap?.roundElapsed < this._elapsed) {
      this._enterPhase(phase);
      this._phase = phase;
    }
    this._elapsed = snap?.roundElapsed;
    if ([P.CONSENT,P.START_CHECK,P.TUNE_WARMUP,P.VALLEY].includes(phase)) {
      const progress = phase === P.VALLEY ? snap.phaseElapsed/REAL_BEAR_TIMING.valleySec : 0;
      if (renderAfter) this.env.draw(t,progress,false);
      this.lastMetrics = { phase, progress };
      return;
    }
    if (snap.visiting && phase !== 'rest') {
      this._updatePlayer(dt,t,snap.signal,false);
      const visit = this.visit.step(dt,snap);
      this.env.update(dt,t,this.camera,this.poseState.focusDist,this.canvas.height);
      if (renderAfter) this.env.draw(t,null,true);
      this.lastMetrics = { phase, ...visit, prints:this.env.trail.count };
      return;
    }
    this.bearRigRoot.position.y = 0;
    this._runPhase(phase, snap?.phaseElapsed ?? 0);
    this._groundPose();
    // Snow builds up on the paws with every metre walked.
    const r = this.bearRigRoot.position;
    const step = Math.hypot(r.x - (this._lastX ?? r.x), r.z - (this._lastZ ?? r.z));
    if (step < 0.2) this._walked = (this._walked ?? 0) + step;
    this._lastX = r.x; this._lastZ = r.z;
    const powder = this.sharedUniforms.uSnowSkin.value;
    const amount = Math.min(0.45, 0.045 * this._walked);
    for (let i = 0; i < this._paws.length; i++) {
      const p = this._paws[i];
      const contact = 1 - THREE.MathUtils.smoothstep(p.liftNow, 0.001, 0.048);
      // Loose powder brushes off in the swing. A raised striking paw sheds it.
      const shed = this.baseKey === 'attack' && !p.hind;
      const target = shed ? 0 : amount * (0.53 + 0.47 * contact);
      powder.setComponent(i, approach(powder.getComponent(i), target, shed ? 8 : 3, dt));
    }

    const sig = snap?.signal;
    const playerExhaling = this.bearRigRoot.visible && Boolean(sig?.breathJudgingReady && sig?.breath?.exhaling);
    const smiling = Boolean(sig?.faceJudgingReady && sig?.face?.smile?.detected);
    const near = this.bearRigRoot.visible && this.bearRigRoot.position.z > -2.5;
    s.alert = approach(s.alert, playerExhaling && near ? 1 : 0, playerExhaling ? 9 : 2, dt);
    s.stare = approach(s.stare, Math.max(s.stareTarget, smiling && near ? 1 : 0), 5, dt);
    s.browKick = approach(s.browKick, 0, 1.4, dt);
    s.bored = approach(s.bored, s.lookAway ? 1 : 0, s.lookAway ? 2.5 : 6, dt);

    // 1. Base clips and the sniff layer.
    s.sniffW = approach(s.sniffW, s.sniffTarget, 5, dt);
    this.poseSampler.layerSniff(s.sniffTime, s.sniffW);
    const open = s.sniffTarget && this.rig.bones.nostrilLeft.position.x - this._nostrilRestX > 0.003;
    if (open && !s.sniffWasOpen) this._cue('sniff');
    s.sniffWasOpen = open;

    // 2. Live layers that never touch the legs.
    this._layerBreath(dt, t);
    this._layerHeadAim(dt, t);
    this._layerFace(dt, t);

    this.bearRigRoot.updateMatrixWorld(true);
    for (const sm of this.rig.skinnedMeshes) sm.skeleton?.update();
    if (this.rig.bones.head) this.sharedUniforms.uSkull.value.setFromMatrix4(this.rig.bones.head.matrixWorld);
    this._updateHeadBasis();
    this._setCoatDensity(this._noseTip.distanceTo(EYE));
    this._trackSwipe();

    // 3. Footsteps from the paws.
    this._detectSteps();

    // 4. The player's eye.
    this._updatePlayer(dt, t, sig, near);

    // 5. Heartbeat, only from a valid pulse reading.
    const chest = phase === P.CHEST_LISTEN;
    if (chest && isPulseReadingValid(snap)) {
      const bpm = sig.pulse.bpm;
      s.pulseClock += dt * bpm / 60;
      if (s.pulseClock >= 1) {
        s.pulseClock -= 1;
        this.heartbeatGlow = 1;
        this._cues.push({ type: 'heart', bpm, gain: 1, dist: 0, pan: 0 });
      }
    } else {
      s.pulseClock = 0;
      this.heartbeatGlow = 0;
    }
    this.heartbeatGlow = Math.max(0, this.heartbeatGlow - dt * 4);

    // 6. Breath steam: bear after each sniff pair, calm breaths when close, player on exhale.
    this._updateSteam(dt, t, playerExhaling, sig);

    this.renderer.getDrawingBufferSize(this._tmpDrawSize);
    this.env.update(dt, t, this.camera, this.poseState.focusDist, this._tmpDrawSize.y || 1080);

    this.lastMetrics = {
      rigId: this.rig.profile.id,
      phase,
      clip: this.baseKey,
      clipTime: Math.round(this.poseSampler.time * 100) / 100,
      rootZ: Math.round(this.bearRigRoot.position.z * 1000) / 1000,
      noseDistanceCm: this._noseDist ? Math.round(this._noseDist * 1000) / 10 : null,
      blinkAmount: Math.round((this._blinkAmt || 0) * 1000) / 1000,
      sniffW: Math.round(s.sniffW * 100) / 100,
      aimW: Math.round(s.aimW * 100) / 100,
      stare: Math.round(s.stare * 100) / 100,
      playerLid: Math.round(s.playerLid * 100) / 100,
    };

    this.lastMetrics.prints = this.env.trail.count;
    if (renderAfter) this.env.draw(t,null,false);
  }

  _layerBreath(dt, t) {
    const s = this.state;
    const ctrl = this.rig.profile.controls;
    const rate = this.baseKey === 'walk' ? 0.55 : 0.32; // breaths per second
    s.breathClock += dt * rate;
    const b = Math.sin(s.breathClock * Math.PI * 2);
    if (this.rig.bones.belly) this._translateBone(this.rig.bones.belly, 0, b * ctrl.bellyBreathMaxM * 0.45, 0);
    const flare = Math.max(0, -b) * 0.0009 * (1 - s.sniffW);
    if (this.rig.capabilities.hasNostrils) {
      this._translateBone(this.rig.bones.nostrilLeft, ctrl.nostrilFlareLeftX / 0.005 * flare, 0, 0);
      this._translateBone(this.rig.bones.nostrilRight, ctrl.nostrilFlareRightX / 0.005 * flare, 0, 0);
    }
    // The chin follows the ribs a little.
    const poll = this.rig.bones.neck?.[1];
    if (poll) this._rotateBone(poll, this._axisPitch, b * 0.008);
    this._bearBreathPhase = s.breathClock % 1;
  }

  _layerHeadAim(dt, t) {
    const s = this.state;
    s.aimW = approach(s.aimW, s.aimTarget, 4, dt);
    const bones = this.rig.bones;
    const tilt = (0.08 + Math.sin(t * 1.48) * 0.06 + 0.16 * s.stare) * s.aimW;
    const yaw = -0.32 * s.aimW + s.bored * 0.94;
    const pitch = (this.baseKey === 'look' || this.baseKey === 'offended' ||
      this.baseKey === 'breathe') ? 0.33 : -0.056;
    s.pitch = approach(s.pitch || 0, pitch * s.aimW, 3.8, dt);
    for (const bone of [bones.neck[0], bones.neck[1], bones.head]) {
      this._rotateBone(bone, this._axisYaw, yaw / 3);
      this._rotateBone(bone, this._axisPitch, s.pitch / 3);
      this._rotateBone(bone, this._axisTilt, tilt / 3);
    }
  }

  _layerFace(dt, t) {
    const s = this.state;
    const ctrl = this.rig.profile.controls;
    const bones = this.rig.bones;
    const cam = this.camera.position;

    // Eyes: on the player, with small saccades unless staring.
    s.saccadeT -= dt;
    if (s.saccadeT <= 0) {
      s.saccadeT = 0.45 + this.rand() * 1.8;
      s.saccade.set((this.rand() - 0.5) * 0.11, (this.rand() - 0.5) * 0.06);
      if (this.baseKey === 'earToChest' && this.rand() < 0.5) s.saccade.x += 0.12; // thinking, eyes aside
    }
    const sacc = 1 - s.stare;
    s.saccadeNow.x = approach(s.saccadeNow.x, s.saccade.x * sacc, 28, dt);
    s.saccadeNow.y = approach(s.saccadeNow.y, s.saccade.y * sacc, 28, dt);
    const yawMax = THREE.MathUtils.degToRad(ctrl.eyeYawMaxDeg);
    const pitchMax = THREE.MathUtils.degToRad(ctrl.eyePitchMaxDeg);
    for (const eye of [bones.eyeLeft, bones.eyeRight]) {
      if (!eye) continue;
      eye.parent.updateWorldMatrix(true, false);
      const d = eye.parent.worldToLocal(this._tmpD.copy(cam)).sub(eye.position);
      const yaw = THREE.MathUtils.clamp(0.42 * Math.atan2(d.x, d.z) + s.saccadeNow.x, -yawMax, yawMax);
      const pitch = THREE.MathUtils.clamp(0.74 * Math.atan2(-d.y, Math.hypot(d.x, d.z)) + s.saccadeNow.y, -pitchMax, pitchMax);
      eye.rotation.set(pitch, yaw, 0);
    }

    // Lids: quick blinks at random, one slow blink in the trick, a squint when staring.
    s.nextBlink -= dt;
    if (s.nextBlink <= 0 && s.blinkT < 0) {
      s.blinkT = 0;
      s.blinkDur = 0.2 + this.rand() * 0.06;
      s.nextBlink = 2.2 + this.rand() * 3.8;
    }
    let blink = 0;
    if (s.blinkT >= 0) {
      s.blinkT += dt;
      const u = s.blinkT / s.blinkDur;
      if (u >= 1) s.blinkT = -1;
      else blink = u < 0.4 ? Math.sin((u / 0.4) * Math.PI / 2) : u < 0.55 ? 1 : Math.cos(((u - 0.55) / 0.45) * Math.PI / 2);
    }
    const authoredBlink = bones.lidLeftUpper.rotation.x / THREE.MathUtils.degToRad(ctrl.lidTopMaxDeg);
    const lidAmt = Math.min(1, Math.max(authoredBlink, blink, 0.16 * s.stare + 0.12 * s.bored));
    this._blinkAmt = lidAmt;
    if (this.rig.capabilities.hasLids) {
      for (const [bone, max] of [
        [bones.lidLeftUpper, ctrl.lidTopMaxDeg], [bones.lidRightUpper, ctrl.lidTopMaxDeg],
        [bones.lidLeftLower, ctrl.lidBottomMaxDeg], [bones.lidRightLower, ctrl.lidBottomMaxDeg],
      ]) {
        if (!bone) continue;
        const q = this._restBoneQuats.get(bone.name);
        if (q) bone.quaternion.copy(q);
        this._rotateBone(bone, this._axisLid, THREE.MathUtils.degToRad(max * lidAmt));
      }
    }
    this.sharedUniforms.uBlinkMask.value = 1 - Math.min(1, Math.max(0, (lidAmt - 0.25) / 0.55));

    // Brows: up when the player breathes or at the double take, down in the stare.
    if (this.rig.capabilities.hasBrows) {
      const lift = 0.0012 + s.alert * 0.004 + Math.max(0, s.browKick) * 0.004
        - s.stare * 0.0026 + Math.min(0, s.browKick) * 0.003 + Math.sin(t * 0.7) * 0.0004;
      const v = THREE.MathUtils.clamp(lift, ctrl.browLiftMinM, ctrl.browLiftMaxM);
      this._translateBone(bones.browLeft, 0, v, 0);
      this._translateBone(bones.browRight, 0, v * 0.9 + s.stare * 0.0008, 0);
    }

    // Ears: both up for a sound, back when bored, one ear turns in the trick.
    if (this.rig.capabilities.hasEars) {
      const perk = s.alert * 0.22 + Math.max(0, s.browKick) * 0.12;
      const back = s.bored * 0.3;
      let single = 0;
      if (s.oneEar >= 0) {
        s.oneEar += dt;
        single = Math.sin(Math.min(1, s.oneEar / 1.1) * Math.PI) * 0.42;
        if (s.oneEar > 1.1) s.oneEar = -1;
      }
      const twitch = Math.max(0, Math.sin(t * 0.9) - 0.96) * 6;
      for (const [list, side] of [[bones.earLeft, 1], [bones.earRight, -1]]) {
        for (const ear of list) {
          this._rotateBone(ear, this._axisEarFold, side * perk);
          this._rotateBone(ear, this._axisEarYaw, side * (back + (side > 0 ? single + twitch * 0.12 : 0)));
        }
      }
    }
  }

  _updateHeadBasis() {
    const b = this.rig.bones;
    const eyeL = b.eyeLeft.getWorldPosition(this._tmpD);
    const eyeR = b.eyeRight.getWorldPosition(this._tmpE);
    const noseTip = this._tmpC.set(0, 0, 0.17).applyMatrix4(b.head.matrixWorld);
    if (b.nostrilLeft && b.nostrilRight) {
      noseTip.copy(b.nostrilLeft.getWorldPosition(this._tmpK)).add(b.nostrilRight.getWorldPosition(this._tmpL)).multiplyScalar(0.5);
    }
    const eyeMid = this._tmpB.copy(eyeL).add(eyeR).multiplyScalar(0.5);
    const snoutFwd = this._tmpF.subVectors(noseTip, eyeMid).normalize();
    const bearLeft = this._tmpG.subVectors(eyeL, eyeR).normalize();
    const headUp = this._tmpH.crossVectors(snoutFwd, bearLeft).normalize();
    const headRight = this._tmpG.crossVectors(headUp, snoutFwd).normalize();
    this._liveHeadRight = (this._liveHeadRight || new THREE.Vector3()).copy(headRight);
    this._liveHeadUp = (this._liveHeadUp || new THREE.Vector3()).copy(headUp);
    this._liveSnoutFwd = (this._liveSnoutFwd || new THREE.Vector3()).copy(snoutFwd);
    this._eyeMid = (this._eyeMid || new THREE.Vector3()).copy(eyeMid);
    this._noseTip = (this._noseTip || new THREE.Vector3()).copy(noseTip);
  }

  _setCoatDensity(distance) {
    // At range many strands project to the same pixel. Match the lost
    // coverage by thickening the remaining hairs.
    const density = 1 - 0.88 * THREE.MathUtils.smoothstep(distance,1.25,4.5);
    for (const coat of this.coats) {
      coat.geometry.instanceCount = Math.ceil(coat.stats.strands * density);
      coat.material.uniforms.uDensity.value = density;
    }
  }

  _groundPose() {
    const { heightHere } = this.env.trail;
    const root = this.bearRigRoot;
    const sit = this.baseKey === 'offended'
      ? THREE.MathUtils.smootherstep(this.poseSampler.time,1.66,2.52) : 0;
    const pelvis = this.rig.bones.pelvis.getWorldPosition(this._tmpI);
    const y = heightHere(pelvis.x,pelvis.z);
    root.position.y = y;
    if (sit) {
      // As the shoulders come up, tuck the chin into the ruff. Both
      // offsets come fresh from the sampled pose on every frame.
      for (const joint of this.rig.bones.neck) joint.position.multiplyScalar(1 - 0.26 * sit);
    }
    for (const p of this._paws) {
      const foot = p.bone;
      const upper = foot.parent.parent;
      if (sit && !p.hind) {
        // Swing back from the shoulders and fold the wrists down into
        // the belly fur. Leave a slight asymmetry as the bear settles.
        const side = p.left ? 1 : -1;
        upper.rotateX((0.234+side*0.022)*sit);
        upper.rotateZ(0.53*side*sit);
        foot.parent.rotateX(0.233*sit);
        foot.parent.rotateZ((-0.81*side+0.085)*sit);
        foot.rotateX(-0.16*sit);
        foot.rotateZ(0.47*side*sit);
      }
      const at = foot.getWorldPosition(this._tmpI);
      const lift = at.y - y - p.restY;
      p.liftNow = lift;
      const floor = heightHere(at.x,at.z);
      const parent = upper.parent.getWorldQuaternion(this._plantParent).invert();
      // A planted paw sinks into the snow; a lifted one clears it.
      const sink = PAW_SINK * (1 - THREE.MathUtils.smoothstep(lift, 0.004, 0.035));
      const shift = this._tmpA.set(0, floor-y-0.005-sink, 0).applyQuaternion(parent);
      upper.position.addScaledVector(shift, p.hind ? 1 : 1-sit);
    }
  }

  _detectSteps() {
    if (!this.bearRigRoot.visible) return;
    const v = this._tmpI;
    // Keep the sun direction fixed and its shadow map over the moving bear.
    const centre = this.rig.bones.pelvis.getWorldPosition(v);
    this.sunLight.target.position.set(centre.x, 0.4, centre.z + 0.18);
    this.sunLight.position.copy(this.sunLight.target.position).add(this.sunOffset);
    // In the walk, prints, puffs and steps land on the clip's exact contact
    // frames (bear-walk-contacts.json); other clips use the paw height.
    const walkT = this.baseKey === 'walk' ? this.poseSampler.time : null;
    const prevT = this._walkPrevT;
    this._walkPrevT = walkT;
    const crossed = at => walkT !== null && prevT != null && walkT !== prevT &&
      (prevT < walkT ? prevT < at && at <= walkT : at > prevT || at <= walkT);
    for (const [index, p] of this._paws.entries()) {
      const y = p.liftNow;
      p.bone.getWorldPosition(v);
      this.env.pawContacts[index].set(v.x,y,v.z);
      const c = this._contacts[index];
      if (walkT !== null && prevT == null && !this._off) {
        const { frames, fps } = WALK_CONTACTS;
        const since = (walkT * fps - c.liftoffFrame + frames) % frames;
        p.down = since >= (c.touchdownFrame - c.liftoffFrame + frames) % frames;
      }
      const lifts = walkT !== null ? crossed(c.liftoffFrame / 30) : p.down && y > 0.035;
      const lands = walkT !== null ? crossed(c.touchdownFrame / 30) : !p.down && y < 0.012;
      if (lifts) p.down = false;
      else if (lands && !p.down) {
        p.down = true;
        const toe = p.bone.children[0]?.getWorldPosition(this._tmpJ);
        const yaw = toe ? Math.atan2(toe.x-v.x, toe.z-v.z) : 0;
        this.env.trail.stamp(v.x,v.z,yaw);
        const dist = v.distanceTo(this.camera.position);
        const right = this._tmpJ.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
        const pan = THREE.MathUtils.clamp(v.sub(this.camera.position).normalize().dot(right), -1, 1);
        const hind = p.hind;
        this.env.emitSnowPuff(p.bone.getWorldPosition(this._tmpJ), hind ? 0.8 : 1);
        this._cues.push({ type: 'step', dist, pan, gain: hind ? 0.8 : 1, paw: index, speed: this.walkSpeed });
        if (this.rand() < 0.5) this._cues.push({ type: 'fur', dist, pan, gain: 0.35, len: 0.35 });
      }
    }
  }

  _updatePlayer(dt, t, sig, near) {
    const s = this.state;
    const cam = this.camera;
    // Breathing movement only from the real chest trace; still when it is missing.
    const breathReady = Boolean(sig?.breathJudgingReady);
    const trace = breathReady && Number.isFinite(sig?.breath?.traceValue) ? sig.breath.traceValue : 0;
    s.bob = approach(s.bob || 0, THREE.MathUtils.clamp(trace, -1, 1), 6, dt);
    this.jacket.position.y = s.bob * 0.006;
    cam.position.copy(EYE);
    cam.position.y += s.bob * 0.004;
    cam.position.z += s.bob * 0.0015;

    // Gaze: idle sky and trees first, then the bear's eyes, always through a spring.
    const goal = this._tmpA;
    if (s.gazeW > 0 && this.bearRigRoot.visible && this._eyeMid) {
      goal.copy(this._eyeMid).lerp(this._noseTip, 0.38);
      goal.y += 0.006;
      if (this.baseKey === 'walk') goal.y -= 0.12;
      if (this.baseKey === 'leave') {
        goal.lerp(this.rig.bones.chest.getWorldPosition(this._tmpK), 0.64);
        goal.y -= 0.10;
      }
      if (this.baseKey === 'offended') {
        const seat = THREE.MathUtils.smoothstep(this.poseSampler.time, 0.8, 2.3);
        goal.y -= 0.43 * seat;
        cam.fov = 58+10*seat;
        cam.updateProjectionMatrix();
      }
      if (this.baseKey === 'earToChest') {
        goal.lerp(this.rig.bones.earLeft[0].getWorldPosition(this._tmpK), 0.36);
      }
      goal.lerp(this._tmpD.copy(EYE).add(IDLE_GAZE), 1 - s.gazeW);
    } else {
      goal.copy(EYE).add(IDLE_GAZE);
    }
    // Tiny eye drift of a person lying still.
    goal.x += Math.sin(t * 0.37) * 0.012;
    goal.y += Math.sin(t * 0.23 + 1) * 0.01;
    const w = near ? 7.5 : 3.3;
    const acc = this._tmpB.copy(goal).sub(s.gaze).multiplyScalar(w * w).addScaledVector(s.gazeVel, -2 * w);
    if (!this._snap.visiting || this._snap.phase === P.REST) {
      s.gazeVel.addScaledVector(acc, dt);
      s.gaze.addScaledVector(s.gazeVel, dt);
    } else s.gazeVel.set(0,0,0);
    cam.up.set(0, 1, 0);
    cam.lookAt(s.gaze);
    cam.updateMatrixWorld(true);

    // Eyes close a little when the bear is close; a real blink closes them.
    const nose = this._noseTip || this._tmpC.set(0, 9, 0);
    this._noseDist = this.bearRigRoot.visible ? nose.distanceTo(cam.position) : 9;
    const closeness = THREE.MathUtils.clamp((0.62 - this._noseDist) / 0.36, 0, 1);
    const blink = sig?.faceJudgingReady && sig?.face?.blink?.detected ? 1 : 0;
    s.playerLid = approach(s.playerLid, Math.max(0.23 * closeness, blink * 0.98), blink ? 18 : 3, dt);
    this.lidUniforms.uClose.value = s.playerLid;
    this.poseState.focusDist = THREE.MathUtils.clamp(this._noseDist, 0.25, 4);
  }

  _updateSteam(dt, t, playerExhaling, sig) {
    const s = this.state;
    s.steamCooldown -= dt;
    if (this.bearRigRoot.visible && this._liveSnoutFwd) {
      if (s.huff > 0) {
        s.huff = Math.max(0, s.huff - dt);
        if (s.steamCooldown <= 0) {
          this._emitPairBreathPuffs(1.8 * Math.sin(Math.PI * s.huff / 0.45));
          s.steamCooldown = 1 / 30;
        }
      } else if (s.sniffW > 0.5) {
        const beat = s.sniffTime % 3;
        const ph = beat < 1.5 ? (beat - 0.94) / 0.39 : (beat - 2.21) / 0.69;
        if (ph > 0 && ph < 1 && s.steamCooldown <= 0) {
          if (!s.exhale) this._cue('exhale', { gain: 0.6 });
          this._emitPairBreathPuffs(Math.sin(Math.PI * ph) * (beat < 1.5 ? 0.79 : 1.0) * s.sniffW);
          s.steamCooldown = 1 / 30;
        }
        s.exhale = ph > 0 && ph < 1;
      } else if (this._noseDist < 2.2 || this.bearRigRoot.position.z > -3) {
        const ph = this._bearBreathPhase;
        if (ph > 0.5 && ph < 0.85 && s.steamCooldown <= 0) {
          this._emitPairBreathPuffs(0.42 * Math.sin(((ph - 0.5) / 0.35) * Math.PI));
          s.steamCooldown = 1 / 15;
        }
      }
    }
    // The player's own breath, only when the signal says they breathe out.
    if (playerExhaling && !s.lastExhaling) s.playerSteam = 0.7;
    s.lastExhaling = playerExhaling;
    if (!playerExhaling) s.playerSteam = 0;
    if (s.playerSteam > 0) {
      s.playerSteam -= dt;
      s.playerSteamCd = (s.playerSteamCd || 0) - dt;
      if (s.playerSteamCd <= 0) {
        const cam = this.camera;
        const fwd = this._tmpI.set(0, 0, -1).applyQuaternion(cam.quaternion);
        const up = this._tmpJ.set(0, 1, 0).applyQuaternion(cam.quaternion);
        const mouth = this._tmpK.copy(cam.position).addScaledVector(up, -0.075).addScaledVector(fwd, 0.05);
        const dir = this._tmpL.set(0.12, 0.62, 0).addScaledVector(fwd, 0.82).normalize();
        const k = Math.min(1, s.playerSteam / 0.7) * (sig?.breath?.activity > 0.8 ? 1.0 : 0.7);
        this.env.emitNostrilPuff(mouth, dir, 1.85 * k);
        s.playerSteamCd = 1 / 20;
      }
    }
  }

  dispose() {
    this.visit?.actor.dispose();
    this.sunLight?.shadow.dispose();
    super.dispose();
  }

  getDebugInfo() {
    const info = super.getDebugInfo();
    info.round = this.lastMetrics || null;
    return info;
  }
}
