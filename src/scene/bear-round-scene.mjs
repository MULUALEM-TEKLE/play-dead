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
import { ROUND_PHASES as P } from '../game/bear-round.mjs';
import { isPulseReadingValid } from '../audio/sound-engine.mjs';

const WALK_SPEED = 0.66; // m/s, from bear.md
const WALK_LOOPS = 8; // 8 x 0.88 m
const WALK_START_SEC = 0.8;
const FADE_TAIL_M = WALK_SPEED * 0.4 * 0.5; // extra travel while walk fades out over 0.4 s
const WALK_START_Z = -(WALK_LOOPS * 0.88) - FADE_TAIL_M;

// The player lies on the back at the bear's right side, head towards -X.
const EYE = new THREE.Vector3(-0.33, 0.165, 0.92);
const IDLE_GAZE = new THREE.Vector3(3.6, 1.5, 0.2);

/** Timing the real bear needs. Holds and judging stay as they are. */
export const REAL_BEAR_TIMING = Object.freeze({
  approachSec: 16.0,
  victoryDepartSec: 5.0,
  failOffendedSec: 4.4,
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
  float top = 1.08 - uClose * (0.50 + 0.30 * arch);
  float bottom = -1.08 + uClose * (0.20 + 0.16 * arch);
  float aTop = smoothstep(top - 0.22, top + 0.03, vP.y);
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
    const res = await super.load(options);
    if (!res.ok) return res;
    this._initRound();
    return res;
  }

  _initRound() {
    const rig = this.rig;
    // Replace the close-up mixer with one that knows every clip.
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.gltf.scene);
    this._restoreRestBones();
    this.mixer = new THREE.AnimationMixer(this.gltf.scene);
    this.acts = {};
    for (const key of ['walk', 'look', 'leanIn', 'sniff', 'earToChest', 'offended', 'leave', 'breathe']) {
      const clip = rig.clips[key];
      if (!clip) continue;
      const act = this.mixer.clipAction(clip);
      act.clampWhenFinished = true;
      this.acts[key] = act;
    }
    // Sniff as an additive layer on the head, ears, brows and nostrils only.
    const overlay = new Set(rig.profile.sniffOverlayBones || []);
    if (rig.clips.sniff) {
      const clip = rig.clips.sniff.clone();
      clip.name = 'sniff-layer';
      clip.tracks = clip.tracks.filter((t) => overlay.has(t.name.split('.')[0]));
      THREE.AnimationUtils.makeClipAdditive(clip, 0, clip, 30);
      this.sniffLayer = this.mixer.clipAction(clip, undefined, THREE.AdditiveAnimationBlendMode);
      this.sniffLayer.setLoop(THREE.LoopRepeat, Infinity);
      this.sniffLayer.setEffectiveWeight(0);
      this.sniffLayer.play();
    }
    this.base = null;
    this.baseKey = '';

    // Paws for step sounds.
    this._paws = ['ForePaw_L', 'ForePaw_R', 'HindPaw_L', 'HindPaw_R']
      .map((name) => rig.boneMap.get(name))
      .filter(Boolean)
      .map((bone) => ({ bone, restY: 0, down: true }));
    this._restoreRestBones();
    this.bearRigRoot.position.set(0, 0, 0);
    this.bearRigRoot.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    for (const p of this._paws) p.restY = p.bone.getWorldPosition(v).y;
    this._nostrilRestX = rig.bones.nostrilLeft ? rig.bones.nostrilLeft.position.x : 0;

    // Player: body under the eye and lids in front of it.
    this._buildPlayer();
    this.camera.fov = 55;
    this.camera.near = 0.03;
    this.camera.updateProjectionMatrix();
    this.poseState.focusDist = 0.6;

    this.state = {
      walking: false,
      sniffW: 0,
      sniffTarget: 0,
      aimW: 0,
      aimTarget: 0,
      aimRate: 2.5,
      aimPoint: new THREE.Vector3(),
      aimGoal: new THREE.Vector3(),
      lookAway: false,
      stare: 0,
      stareTarget: 0,
      alert: 0,
      bored: 0,
      browKick: 0,
      oneEar: -1,
      blinkT: -1,
      blinkDur: 0.22,
      nextBlink: 2.4,
      saccadeT: 0,
      saccade: new THREE.Vector2(),
      saccadeNow: new THREE.Vector2(),
      gaze: EYE.clone().add(IDLE_GAZE),
      gazeVel: new THREE.Vector3(),
      gazeW: 0,
      playerLid: 0,
      pulseClock: 0,
      steamCooldown: 0,
      playerSteam: 0,
      lastExhaling: false,
      huffDone: false,
      sniffWasOpen: false,
      lastClipTime: 0,
      breathClock: 0,
    };
    this.rand = seeded(4242);
    this._phase = null;
    this._phaseT = 0;
    this._fired = new Set();
    this._resetBearFar(false);
    this._roundReady = true;
    this.renderer.compile(this.scene, this.camera);
  }

  _buildPlayer() {
    const jacket = new THREE.MeshStandardMaterial({ color: '#29323d', roughness: 0.93, metalness: 0 });
    const group = new THREE.Group();
    group.name = 'PlayerBody';
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.34, 6, 18), jacket);
    torso.rotation.z = Math.PI / 2;
    torso.scale.set(0.82, 1, 1.12);
    torso.position.set(0.18, 0.045, 0.92);
    const legs = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.75, 6, 14), jacket);
    legs.rotation.z = Math.PI / 2;
    legs.scale.set(0.7, 1, 1.35);
    legs.position.set(0.86, 0.0, 0.92);
    for (const m of [torso, legs]) {
      m.castShadow = true;
      m.receiveShadow = true;
      group.add(m);
    }
    this.scene.add(group);
    this.disposables.push(jacket, torso.geometry, legs.geometry);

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
    if (this.lidUniforms) this.lidUniforms.uAspect.value = width / height;
  }

  drainCues() {
    const out = this._cues;
    this._cues = [];
    return out;
  }

  update(dtSec = 1 / 60, snapshot = null) {
    if (!this.loaded || this.disposed) return;
    this._snap = snapshot;
    const dt = Math.min(Math.max(dtSec, 0.001), 0.1);
    this._stepSimulation(dt, true);
  }

  stepFixed(dtSec, snapshot = this._snap) {
    this.update(dtSec, snapshot);
  }

  // ---------------------------------------------------------------- clips

  _play(key, { fade = 0.35, timeScale = 1, from = null, loop = false } = {}) {
    const next = this.acts[key];
    if (!next) return;
    if (this.base === next) {
      next.paused = false;
      next.enabled = true;
      next.timeScale = timeScale;
      if (from !== null) next.time = from;
      next.setEffectiveWeight(1);
      return;
    }
    next.reset();
    next.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
    next.clampWhenFinished = !loop;
    next.timeScale = timeScale;
    next.time = from !== null ? from : timeScale < 0 ? next.getClip().duration : 0;
    next.setEffectiveWeight(1);
    next.play();
    if (this.base && fade > 0) {
      this.base.crossFadeTo(next, fade, false);
    } else if (this.base) {
      this.base.stop();
    }
    this.base = next;
    this.baseKey = key;
    if (key !== 'walk' && key !== 'breathe') this._cue('fur', { gain: 0.6, len: Math.min(1.6, next.getClip().duration * 0.5) });
  }

  _snapTo(key, opts = {}) {
    for (const a of Object.values(this.acts)) a.stop();
    this.base = null;
    this._play(key, { ...opts, fade: 0 });
  }

  _resetBearFar(visible) {
    this.bearRigRoot.visible = visible;
    this.bearRigRoot.position.set(0, 0, WALK_START_Z);
    this.state && (this.state.walking = false);
    this._snapTo('walk', { loop: true, timeScale: 1 });
    this.acts.walk.paused = true;
    this.acts.walk.time = 0;
    if (this.state) {
      this.state.sniffTarget = 0;
      this.state.sniffW = 0;
      this.state.aimTarget = 0;
      this.state.aimW = 0;
      this.state.stareTarget = 0;
      this.state.lookAway = false;
      this.state.gazeW = 0;
      this.state.huffDone = false;
    }
    this.env.resetSteam();
  }

  _ensureNear() {
    const far = this.bearRigRoot.position.z < -0.05 || !this.bearRigRoot.visible;
    const wrongClip = ['walk', 'leave', 'offended'].includes(this.baseKey);
    if (far || wrongClip) {
      this.bearRigRoot.visible = true;
      this.bearRigRoot.position.set(0, 0, 0);
      this.state.walking = false;
      this._snapTo('breathe', { loop: true });
      this.state.gazeW = 1;
    }
  }

  // ------------------------------------------------------------- director

  _once(key, cond, fn) {
    if (!cond || this._fired.has(key)) return;
    this._fired.add(key);
    fn();
  }

  _enterPhase(phase, prev) {
    const s = this.state;
    this._fired = new Set();
    s.lookAway = false;
    s.aimRate = 2.5;
    switch (phase) {
      case P.CONSENT:
      case P.START_CHECK:
      case P.TUNE_WARMUP:
        this._resetBearFar(false);
        break;
      case P.APPROACH:
        this._resetBearFar(true);
        break;
      case P.SNIFF_1_WARN:
      case P.SNIFF_2_WARN: {
        const leaning = this.baseKey === 'leanIn' && this.base.timeScale > 0 && prev === P.APPROACH;
        if (!leaning) {
          this._ensureNear();
          const warn = this.config?.sniffWarnSec ?? 1.3;
          this._play('leanIn', { fade: 0.35, timeScale: 2.6 / Math.max(0.6, warn) });
        }
        s.aimTarget = 0.7;
        s.gazeW = 1;
        break;
      }
      case P.SNIFF_1:
      case P.SNIFF_2:
        this._ensureNearLean();
        s.sniffTarget = 1;
        this.sniffLayer.time = 0;
        s.aimTarget = 0.85;
        break;
      case P.BREATHE_PAUSE_1:
        s.sniffTarget = 0;
        s.aimTarget = 0.55;
        break;
      case P.CHEST_LISTEN_WARN:
        this._ensureNear();
        s.sniffTarget = 0;
        s.aimTarget = 0.25;
        this._play('leanIn', { fade: 0.35, timeScale: 2.6 / 1.4, from: 0 });
        break;
      case P.CHEST_LISTEN:
        this._ensureNear();
        s.aimTarget = 0;
        this._play('earToChest', { fade: 0.3 });
        break;
      case P.BREATHE_PAUSE_2:
        s.aimTarget = 0.3;
        s.sniffTarget = 0;
        break;
      case P.VICTORY_DEPART:
        s.sniffTarget = 0;
        s.aimTarget = 0;
        s.stareTarget = 0;
        this._play('leave', { fade: 0.45 });
        break;
      case P.FAIL_OFFENDED:
        s.sniffTarget = 0;
        s.aimTarget = 0;
        s.stareTarget = 0;
        s.huffDone = false;
        this._play('offended', { fade: 0.4 });
        break;
      default:
        break;
    }
  }

  _ensureNearLean() {
    if (this.baseKey !== 'leanIn') {
      this._ensureNear();
      this._play('leanIn', { fade: 0.35, from: 2.0, timeScale: 1 });
    }
  }

  _runPhase(phase, t, snap) {
    const s = this.state;
    const cfg = snap?.config || {};
    switch (phase) {
      case P.APPROACH: {
        const walkEnd = WALK_START_SEC + WALK_LOOPS * (this.acts.walk.getClip().duration);
        const approachSec = this.approachSec || REAL_BEAR_TIMING.approachSec;
        this._once('walk', t >= WALK_START_SEC, () => {
          this.acts.walk.paused = false;
          this.acts.walk.time = 0;
          s.walking = true;
        });
        this._once('look-at-steps', t >= 3.0, () => { s.gazeW = 1; });
        this._once('stop', t >= walkEnd, () => {
          s.walking = false;
          this._play('look', { fade: 0.4 });
        });
        this._once('lean', t >= approachSec - 0.8, () => {
          this._play('leanIn', { fade: 0.45 });
          s.aimTarget = 0.6;
        });
        break;
      }
      case P.BREATHE_PAUSE_1:
        this._once('back', t >= 0.4, () => this._play('leanIn', { fade: 0.3, timeScale: -1.1 }));
        this._once('stand', t >= 2.9, () => this._play('breathe', { fade: 0.45, loop: true }));
        break;
      case P.BREATHE_PAUSE_2:
        // The trick: it backs off, looks away as if bored, then a double take.
        this._once('back', t >= 0.1, () => this._play('leanIn', { fade: 0.45, timeScale: -1.15, from: 2.6 }));
        this._once('stand', t >= 2.4, () => this._play('breathe', { fade: 0.45, loop: true }));
        this._once('away', t >= 2.2, () => {
          s.lookAway = true;
          s.aimTarget = 0.9;
          s.aimRate = 1.6;
          s.bored = 1;
        });
        this._once('double-take', t >= 4.5, () => {
          s.lookAway = false;
          s.aimRate = 11;
          s.aimTarget = 1;
          s.bored = 0;
          s.alert = 1;
          s.browKick = 1;
          this._cue('fur', { gain: 0.5, len: 0.4 });
        });
        break;
      case P.SNIFF_2:
        this._once('sniff-off', t >= 3.0, () => { s.sniffTarget = 0; });
        this._once('stare', t >= 3.2, () => { s.stareTarget = 1; s.aimTarget = 1; });
        this._once('slow-blink', t >= 4.1, () => { s.blinkT = 0; s.blinkDur = 0.95; });
        this._once('one-ear', t >= 5.3, () => { s.oneEar = 0; });
        break;
      case P.FAIL_OFFENDED:
      case P.RESULT:
        if (this.baseKey === 'offended') {
          const ct = this.base.time;
          if (!s.huffDone && ct >= 3.18) {
            s.huffDone = true;
            this._cue('huff', { gain: 1 });
            s.browKick = -1;
          }
          if (ct >= 3.4) { s.aimTarget = 0.6; s.stareTarget = 1; }
        }
        break;
      default:
        break;
    }
    void cfg;
  }

  // --------------------------------------------------------------- cues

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
    if (phase !== this._phase) {
      const prev = this._phase;
      this._phase = phase;
      this._enterPhase(phase, prev);
    }
    this._runPhase(phase, snap?.phaseElapsed ?? 0, snap);

    const sig = snap?.signal;
    const playerExhaling = Boolean(sig?.breathJudgingReady && sig?.breath?.exhaling);
    const smiling = Boolean(sig?.faceJudgingReady && sig?.face?.smile?.detected);
    const near = this.bearRigRoot.visible && this.bearRigRoot.position.z > -2.5;
    if (playerExhaling && near) s.alert = Math.max(s.alert, 1);
    s.alert = Math.max(0, s.alert - dt * 0.8);
    s.stare = approach(s.stare, Math.max(s.stareTarget, smiling && near ? 1 : 0), 5, dt);
    s.browKick = approach(s.browKick, 0, 1.4, dt);
    s.bored = approach(s.bored, s.lookAway ? 1 : 0, 2, dt);

    // 1. Base clips and the sniff layer.
    s.sniffW = approach(s.sniffW, s.sniffTarget, 5, dt);
    if (this.sniffLayer) this.sniffLayer.setEffectiveWeight(s.sniffW);
    this._restoreRestBones();
    this.mixer.update(dt);

    // Root travel for the walk only, tied to the walk weight so a fade never skates.
    if (s.walking || (this.acts.walk.isRunning() && this.baseKey !== 'walk')) {
      const w = this.acts.walk.isRunning() && !this.acts.walk.paused ? this.acts.walk.getEffectiveWeight() : 0;
      this.bearRigRoot.position.z = Math.min(0, this.bearRigRoot.position.z + WALK_SPEED * w * this.acts.walk.timeScale * dt);
    }
    this.bearRigRoot.updateMatrixWorld(true);

    // Sniff intake cue before any procedural nostril flare.
    const nos = this.rig.bones.nostrilLeft;
    if (nos) {
      const open = nos.position.x - this._nostrilRestX > 0.0021;
      if (open && !s.sniffWasOpen && this.bearRigRoot.visible) this._cue('sniff', { gain: 0.9 });
      s.sniffWasOpen = open;
    }

    // 2. Live layers that never touch the legs.
    this._layerBreath(dt, t);
    this._layerHeadAim(dt);
    this._layerFace(dt, t);

    this.bearRigRoot.updateMatrixWorld(true);
    for (const sm of this.rig.skinnedMeshes) sm.skeleton?.update();
    if (this.rig.bones.head) this.sharedUniforms.uSkull.value.setFromMatrix4(this.rig.bones.head.matrixWorld);
    this._updateHeadBasis();

    // 3. Footsteps from the paws.
    this._detectSteps();

    // 4. The player's eye.
    this._updatePlayer(dt, t, sig, near);

    // 5. Heartbeat, only from a valid pulse reading.
    const chest = phase === P.CHEST_LISTEN || phase === P.CHEST_LISTEN_WARN;
    if (chest && snap && !snap.pausedWeakSignal && isPulseReadingValid(snap)) {
      const bpm = THREE.MathUtils.clamp(sig.pulse.bpm, 35, 180);
      s.pulseClock += dt * bpm / 60;
      if (s.pulseClock >= 1) {
        s.pulseClock -= 1;
        this.heartbeatGlow = 1;
        this._cues.push({ type: 'heart', bpm, gain: 1, dist: 0, pan: 0 });
      }
    } else {
      s.pulseClock = 0.85;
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
      clipTime: this.base ? Math.round(this.base.time * 100) / 100 : 0,
      rootZ: Math.round(this.bearRigRoot.position.z * 1000) / 1000,
      noseDistanceCm: this._noseDist ? Math.round(this._noseDist * 1000) / 10 : null,
      blinkAmount: Math.round((this._blinkAmt || 0) * 1000) / 1000,
      sniffW: Math.round(s.sniffW * 100) / 100,
      aimW: Math.round(s.aimW * 100) / 100,
      stare: Math.round(s.stare * 100) / 100,
      playerLid: Math.round(s.playerLid * 100) / 100,
    };

    if (renderAfter) this.renderer.render(this.scene, this.camera);
  }

  _layerBreath(dt, t) {
    const s = this.state;
    const ctrl = this.rig.profile.controls;
    const rate = this.baseKey === 'walk' && s.walking ? 0.55 : 0.32; // breaths per second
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

  _layerHeadAim(dt) {
    const s = this.state;
    s.aimW = approach(s.aimW, s.aimTarget, s.aimRate, dt);
    const cam = this.camera.position;
    // Goal: just below the player's eye, or a far point to the side when bored.
    if (s.lookAway) s.aimGoal.set(-2.2, 0.6, -1.6);
    else s.aimGoal.copy(cam).add(this._tmpC.set(0.03, -0.07, 0));
    if (s.aimPoint.lengthSq() === 0) s.aimPoint.copy(s.aimGoal);
    s.aimPoint.lerp(s.aimGoal, 1 - Math.exp(-s.aimRate * 2.2 * dt));
    if (s.aimW < 0.003 || !this.bearRigRoot.visible) return;

    const chain = [this.rig.bones.neck?.[0], this.rig.bones.neck?.[1], this.rig.bones.head].filter(Boolean);
    const head = this.rig.bones.head;
    if (!head) return;
    const shares = [0.34, 0.5, 1.0];
    const qParent = new THREE.Quaternion();
    const qBone = new THREE.Quaternion();
    const qDelta = new THREE.Quaternion();
    const qId = new THREE.Quaternion();
    const fwd = new THREE.Vector3();
    const want = new THREE.Vector3();
    const hp = new THREE.Vector3();
    chain.forEach((bone, i) => {
      head.updateWorldMatrix(true, false);
      head.getWorldPosition(hp);
      fwd.set(0, 0, 1).transformDirection(head.matrixWorld);
      want.copy(s.aimPoint).sub(hp).normalize();
      qDelta.setFromUnitVectors(fwd, want);
      const angle = 2 * Math.acos(Math.min(1, Math.abs(qDelta.w)));
      const maxAngle = 0.75;
      const scale = angle > maxAngle ? maxAngle / angle : 1;
      qDelta.copy(qId).slerp(qDelta.clone(), shares[i] * s.aimW * scale);
      bone.parent.getWorldQuaternion(qParent);
      bone.getWorldQuaternion(qBone);
      qBone.premultiply(qDelta);
      bone.quaternion.copy(qParent.invert().multiply(qBone));
    });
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
      const yaw = THREE.MathUtils.clamp(Math.atan2(d.x, d.z) + s.saccadeNow.x, -yawMax, yawMax);
      const pitch = THREE.MathUtils.clamp(Math.atan2(-d.y, Math.hypot(d.x, d.z)) + s.saccadeNow.y, -pitchMax, pitchMax);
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
    const lidAmt = Math.min(1, Math.max(blink, 0.16 * s.stare + 0.12 * s.bored));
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

  _detectSteps() {
    if (!this.bearRigRoot.visible) return;
    const v = this._tmpI;
    for (const p of this._paws) {
      const y = p.bone.getWorldPosition(v).y - p.restY;
      if (p.down && y > 0.035) p.down = false;
      else if (!p.down && y < 0.012) {
        p.down = true;
        const dist = v.distanceTo(this.camera.position);
        const right = this._tmpJ.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
        const pan = THREE.MathUtils.clamp(v.sub(this.camera.position).normalize().dot(right), -1, 1);
        const hind = p.bone.name.startsWith('Hind');
        this._cues.push({ type: 'step', dist, pan, gain: hind ? 0.8 : 1 });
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
    s.bob = approach(s.bob || 0, trace, 6, dt);
    cam.position.copy(EYE);
    cam.position.y += s.bob * 0.004;
    cam.position.z += s.bob * 0.0015;

    // Gaze: idle sky and trees first, then the bear's eyes, always through a spring.
    const goal = this._tmpA;
    if (s.gazeW > 0.5 && this.bearRigRoot.visible && this._eyeMid) {
      goal.copy(this._eyeMid);
      if (this.baseKey === 'leave' || this.baseKey === 'walk') goal.y -= 0.12;
    } else {
      goal.copy(EYE).add(IDLE_GAZE);
    }
    // Tiny eye drift of a person lying still.
    goal.x += Math.sin(t * 0.37) * 0.012;
    goal.y += Math.sin(t * 0.23 + 1) * 0.01;
    const w = 2.4;
    const acc = this._tmpB.copy(goal).sub(s.gaze).multiplyScalar(w * w).addScaledVector(s.gazeVel, -2 * w);
    s.gazeVel.addScaledVector(acc, dt);
    s.gaze.addScaledVector(s.gazeVel, dt);
    cam.up.set(0, 1, 0);
    cam.lookAt(s.gaze);
    cam.updateMatrixWorld(true);

    // Eyes close a little when the bear is close; a real blink closes them.
    const nose = this._noseTip || this._tmpC.set(0, 9, 0);
    this._noseDist = near ? nose.distanceTo(cam.position) : 9;
    const closeness = THREE.MathUtils.clamp((0.62 - this._noseDist) / 0.36, 0, 1);
    const blink = sig?.faceJudgingReady && sig?.face?.blink?.detected ? 1 : 0;
    s.playerLid = approach(s.playerLid, Math.max(0.42 * closeness, blink * 0.98), blink ? 18 : 3, dt);
    this.lidUniforms.uClose.value = s.playerLid;
    this.poseState.focusDist = THREE.MathUtils.clamp(this._noseDist, 0.25, 4);
  }

  _updateSteam(dt, t, playerExhaling, sig) {
    const s = this.state;
    s.steamCooldown -= dt;
    if (this.bearRigRoot.visible && this._liveSnoutFwd) {
      if (s.sniffW > 0.5) {
        const beat = this.sniffLayer.time % 3;
        const ph = beat < 1.5 ? (beat - 0.94) / 0.39 : (beat - 2.21) / 0.69;
        if (ph > 0 && ph < 1 && s.steamCooldown <= 0) {
          if (ph < 0.1) this._cue('exhale', { gain: 0.6 });
          this._emitPairBreathPuffs(Math.sin(Math.PI * ph) * (beat < 1.5 ? 0.79 : 1.0) * s.sniffW);
          s.steamCooldown = 1 / 30;
        }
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
    if (s.playerSteam > 0) {
      s.playerSteam -= dt;
      s.playerSteamCd = (s.playerSteamCd || 0) - dt;
      if (s.playerSteamCd <= 0) {
        const cam = this.camera;
        const fwd = this._tmpI.set(0, 0, -1).applyQuaternion(cam.quaternion);
        const up = this._tmpJ.set(0, 1, 0).applyQuaternion(cam.quaternion);
        const mouth = this._tmpK.copy(cam.position).addScaledVector(up, -0.075).addScaledVector(fwd, 0.05);
        const dir = this._tmpL.set(0.15, 0.9, 0).addScaledVector(fwd, 0.5).normalize();
        const k = Math.min(1, s.playerSteam / 0.7) * (sig?.breath?.activity > 0.8 ? 1.0 : 0.7);
        this.env.emitNostrilPuff(mouth, dir, 0.9 * k);
        s.playerSteamCd = 1 / 20;
      }
    }
  }

  getDebugInfo() {
    const info = super.getDebugInfo();
    info.round = this.lastMetrics || null;
    return info;
  }
}
