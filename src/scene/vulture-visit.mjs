import * as T from 'three';
import { VISIT as V, VISIT_SECONDS, isStare } from '../game/vulture-round.mjs';

const { lerp, smootherstep: ease } = T.MathUtils;
const UP = new T.Vector3(0,1,0);
const TURN = 0.34;
const perch = new T.Vector3(-0.613,0,-0.175);

// Stretch the quiet periods, not the wingbeats, toe lifts or peck.
// In particular the first stare ends before the head switches sides.
function timeAt(phase,t) {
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
    this.down = [false,false];
    this.reset();
  }

  reset() {
    this.actor.root.visible = false;
    this.down.fill(false);
    this.phase = null;
    this.forgiven = Infinity;
    this.blinks = 0;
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
    const pose = actor.set(clip, failed ? clip-age : Infinity, { clock:time, rest, membrane });
    actor.root.visible = true;
    actor.root.position.applyAxisAngle(UP,TURN).add(perch);
    actor.root.rotation.y += TURN;
    actor.root.position.y += trail.heightHere(actor.root.position.x,actor.root.position.z);
    actor.root.updateMatrixWorld(true);
    const { bones } = actor.motion;
    for (let i=0;i<2;i++) {
      const prefix = i === 0 ? 'Bip01_L_' : 'Bip01_R_';
      const toe = bones[prefix+'Toe1'];
      const p = toe.getWorldPosition(this.foot);
      // The claw bases are 2 cm above a flat floor. Move the entire
      // foot chain to its own patch of snow, preserving the lift in the hop.
      const floor = trail.heightHere(p.x,p.z);
      const offset = (floor-trail.heightHere(actor.root.position.x,actor.root.position.z)) * (1-pose.flight);
      const foot = bones[prefix+'Foot'];
      foot.getWorldPosition(p);
      p.y += offset - 0.025*(1-pose.flight); // talons sink about 5 mm into the snow
      foot.position.copy(foot.parent.worldToLocal(p));
      toe.getWorldPosition(p);
      const lift = p.y-floor;
      trail.paws[i].set(p.x,Math.max(0,lift-0.02),p.z);
      if (lift > 0.052) this.down[i] = false;
      if (!this.down[i] && lift < 0.032 && pose.flight < 0.1) {
        this.down[i] = true;
        trail.stamp(p.x,p.z,TURN,true);
        env.emitSnowPuff(p,0.7);
        stage._cues.push({type:'step',who:'eagle',dist:1.4,pan:i===0?-0.14:0.14});
      }
    }
    sunLight.target.position.copy(perch).y = 0.47;
    sunLight.position.copy(sunLight.target.position).add(stage.sunOffset);
    for (const beat of [0.12,0.68,1.42,10.2,10.78,11.38]) {
      stage._once('wing'+beat, (phase === V.LAND ? beat < 2 : phase === V.FLY && beat > 10) &&
        clip >= beat, () => stage._cues.push({type:'wing',pan:beat>10 ? 0.5 : -0.5,dist:beat>10 ? 2.5 : 3-beat}));
    }
    // Flare into the snow, and the push off it.
    stage._once('eagle-land', phase === V.LAND && clip >= 1.42, () => stage._cues.push({type:'land',dist:1.6,pan:-0.2}));
    stage._once('eagle-takeoff', phase === V.FLY && clip >= 10.2, () => stage._cues.push({type:'takeoff',dist:1.8,pan:0.3}));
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
