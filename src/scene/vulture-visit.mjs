import * as T from 'three';
import { VISIT as V, VISIT_SECONDS, isStare } from '../game/vulture-round.mjs';
import C from './eagle-sound-contacts.json' with { type: 'json' };

const { lerp, smootherstep: ease } = T.MathUtils;
const UP = new T.Vector3(0,1,0);
const IDENTITY = new T.Quaternion();
const TURN = 0.34;
const perch = new T.Vector3(-0.613,0,-0.175);

// Stretch the quiet periods, not the wingbeats, toe lifts or peck.
// In particular the first stare ends before the head switches sides.
export function timeAt(phase,t) {
  switch (phase) {
    case V.LAND:
      if (t < 2.2) return t;
      if (t < 7.5) return lerp(2.2,3.05,(t-2.2)/5.3);
      if (t < 8.5) return lerp(3.05,3.95,t-7.5);
      return lerp(3.95,5.82,(t-8.5)/4.5);
    case V.STARE_1: return lerp(5.82,6.28,t/4);
    case V.BLINK_BREAK: return lerp(6.28,6.72,t/10);
    case V.STARE_2: return lerp(6.72,7.03,t/6);
    case V.FLY:
      if (t < 2) return 7.03+t*0.52;
      if (t < 6.7) return lerp(8.07,10.15,(t-2)/4.7);
      return 10.15+t-6.7;
    default: return 0;
  }
}

export class VisitDirector {
  constructor(actor, stage) {
    this.actor = actor;
    this.stage = stage;
    this.eye = new T.Vector3();
    this.target = new T.Vector3();
    this.foot = new T.Vector3();
    this.normal = new T.Vector3();
    this.tilt = new T.Quaternion();
    this.parentRotation = new T.Quaternion();
    this.down = [false,false];
    this.reset();
  }

  reset() {
    this.actor.root.visible = false;
    this.down.fill(false);
    this.phase = null;
    this.forgiven = Infinity;
    this.blinks = 0;
    this.prevClip = null;
  }

  step(dt,snap) {
    const { actor, stage } = this;
    const { camera, env, state, time, sunLight } = stage;
    const { trail } = env;
    const phase = snap.phase;
    const t = snap.phaseElapsed;
    const failed = snap.failedStare;
    if (phase === V.REST || (phase === 'result' && !failed)) {
      actor.root.visible = false;
      this.prevClip = null;
      return;
    }
    const age = phase === 'result' ? VISIT_SECONDS[V.FLUSTERED] : t;
    const clip = failed ? timeAt(failed.phase,failed.elapsed) : timeAt(phase,t);
    const rest = phase === V.BLINK_BREAK ? ease(t,0,2)-ease(t,7.6,10) : 0;
    if (this.phase !== phase) {
      this.phase = phase;
      this.blinks = 0;
      this.forgiven = Infinity;
      if (phase === V.FLUSTERED) stage._cues.push({type:'ruff'});
      if (phase === V.LAND) stage._cues.push({type:'scream',dist:14,pan:-0.6});
      if (phase === V.BLINK_BREAK) stage._cues.push({type:'ruff',gain:0.6});
    }
    if (isStare(phase) && snap.blinks > this.blinks) {
      this.forgiven = time;
      this.blinks = snap.blinks;
    }
    const swipe = time-this.forgiven;
    const membrane = isStare(phase)
      ? ease(swipe,0,0.12)-ease(swipe,0.12,0.32) : undefined;
    // The bow and farewell stretch on the visit clock. Only their
    // trigger instants follow that clock, never the 320 ms lid sweep.
    const blinkAge = phase === V.LAND ? t - (t < 8.5 ? 3.57 : 11.12) :
      phase === V.FLY ? t - 4.60 : Infinity;
    const pose = actor.set(clip, failed ? clip-age : Infinity, { clock:time, rest, membrane, blinkAge });
    actor.root.visible = true;
    actor.root.position.applyAxisAngle(UP,TURN).add(perch);
    actor.root.rotation.y += TURN;
    const snow = trail.heightHere(actor.root.position.x,actor.root.position.z);
    actor.root.position.y += snow;
    actor.root.updateMatrixWorld(true);
    const { bones } = actor.motion;
    for (let i=0;i<2;i++) {
      const prefix = i === 0 ? 'Bip01_L_' : 'Bip01_R_';
      const foot = bones[prefix+'Foot'];
      const p = foot.getWorldPosition(this.foot);
      const floor = trail.heightHere(p.x,p.z);
      // The lowest scutes sit 2.7 mm above bind zero, the talon tips
      // at zero and the foot pivot 26 mm up. Fit the support plane across
      // the toes and hallux. Preserve the animated hop above this plane.
      const weight = 1-pose.flight;
      if (weight>0) {
        const dx = trail.heightHere(p.x+.06,p.z)-trail.heightHere(p.x-.06,p.z);
        const dz = trail.heightHere(p.x,p.z+.11)-trail.heightHere(p.x,p.z-.11);
        this.normal.set(-dx/.12,1,-dz/.22).normalize();
        const inv = foot.parent.getWorldQuaternion(this.parentRotation).invert();
        this.tilt.setFromUnitVectors(UP,this.normal);
        this.tilt.premultiply(inv).multiply(inv.invert());
        this.tilt.slerp(IDENTITY,1-weight);
        foot.quaternion.premultiply(this.tilt);
        p.y += (floor-snow-.013)*weight;
        foot.position.copy(foot.parent.worldToLocal(p));
        foot.getWorldPosition(p);
      }
      const lift = p.y-floor-.021;
      trail.paws[i].set(p.x,Math.max(0,lift),p.z);
      if (lift > .03) this.down[i] = false;
      if (!this.down[i] && lift < .006 && pose.flight < .1 && clip >= C.land) {
        this.down[i] = true;
        trail.stamp(p.x,p.z,TURN,true);
        p.y = floor;
        env.emitSnowPuff(p,0.7);
        stage._cues.push({type:'step',who:'eagle',dist:1.4,pan:i===0?-0.14:0.14});
      }
    }
    sunLight.target.position.copy(perch).y = 0.47;
    sunLight.position.copy(sunLight.target.position).add(stage.sunOffset);
    // Sounds on the eagle clip's own contact times (eagle-sound-contacts.json),
    // when the visit clock crosses them.
    const prev = this.prevClip;
    this.prevClip = failed ? null : clip;
    if (!failed && prev != null && clip > prev && clip - prev < 0.5) {
      const crossed = at => prev < at && at <= clip;
      const cue = c => stage._cues.push(c);
      for (const at of C.wingBeats) {
        if (!crossed(at) || (at >= C.takeOff - 0.1 && at <= C.takeOff)) continue;
        if (at > 8.73 && at < 9.74) cue({type:'ruff',dist:1.5,pan:-0.2});
        else cue({type:'wing',pan:at > 10 ? 0.5 : -0.4,dist:at < C.land ? 3.2-2*at : at > 10 ? 1.6+3*(at-10.4) : 1.5});
      }
      if (crossed(C.land)) cue({type:'land',dist:1.6,pan:-0.2});
      if (crossed(C.hopUp)) cue({type:'step',who:'eagle',dist:1.5,pan:-0.1,gain:1.4});
      if (crossed(C.hopDown)) cue({type:'land',dist:1.4,pan:-0.1,gain:0.4});
      if (crossed(C.takeOff - 0.07)) cue({type:'takeoff',dist:1.8,pan:0.3});
    }
    const eye = bones.BN_Eye_L.getWorldPosition(this.eye);
    eye.lerp(bones.BN_Eye_R.getWorldPosition(this.foot),0.5);
    const close = pose.lean;
    const target = this.target.copy(actor.root.position);
    target.y += 0.57;
    target.lerp(eye,0.10+0.90*close);
    target.y -= 0.022*close;
    if (failed) target.y -= 0.05 * ease(age,0,0.48);
    if (clip > 10.45) {
      const exit = ease(clip,10.45,12.0);
      target.lerp(this.foot.copy(camera.position).add(new T.Vector3(1.7,2.9,-2.35)), exit);
    }
    const speed = clip < 2 || clip > 10 ? 6.8 : 13;
    state.gaze.lerp(target,1-Math.exp(-dt*speed));
    camera.lookAt(state.gaze);
    const wide = 62 + 11*ease(clip,3.10,3.58) - 6*ease(clip,8.5,9.5);
    camera.fov = lerp(wide, failed ? 37+17*ease(age,0,0.55) : 37,close);
    camera.updateProjectionMatrix();
    stage.poseState.focusDist = camera.position.distanceTo(eye);
    return { clip, eyeDistance:stage.poseState.focusDist, yaw:pose.yaw, fluster:pose.fluster };
  }
}
