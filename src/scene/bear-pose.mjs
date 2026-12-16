import { Quaternion, Vector3, MathUtils } from 'three';

// A held clip must write even the channels which haven't changed. The underlying
// pose is saved *before* live layers, so a transition never doubles a head turn.
export class BearPose {
  constructor(rig) {
    this.joints = [...rig.boneMap.values()].map(bone => ({
      bone, pos: bone.position.clone(), rot: bone.quaternion.clone(),
      previousPos: bone.position.clone(), previousRot: bone.quaternion.clone(),
      fromPos: bone.position.clone(), fromRot: bone.quaternion.clone(),
    }));
    this.clips = {};
    for (const [name, clip] of Object.entries(rig.clips)) {
      if (!clip) continue;
      const tracks = [];
      for (const track of clip.tracks) {
        const [node, prop] = track.name.split(/\.(?=[^.]+$)/);
        const target = rig.boneMap.get(node)?.[prop];
        if (!target || !['position', 'quaternion'].includes(prop)) continue;
        tracks.push({ node, target, curve: track.createInterpolant() });
      }
      this.clips[name] = { duration: clip.duration, tracks };
    }
    const mask = rig.profile.sniffOverlayBones || [];
    this.sniff = (this.clips.sniff?.tracks || []).filter(track => mask.includes(track.node))
      .map(({ target, curve }) => {
        const start = target.clone().fromArray(curve.evaluate(0));
        if (start.isQuaternion) start.invert();
        return { target, curve, start };
      });
    this.dp = new Vector3();
    this.dq = new Quaternion();
    this.identity = new Quaternion();
  }

  play(key, fade = 0.4) {
    if (!this.clips[key]) throw new Error(`No bear clip for ${key}`);
    this.key = key;
    this.fade = fade;
    for (const j of this.joints) {
      j.fromPos.copy(j.previousPos);
      j.fromRot.copy(j.previousRot);
    }
  }

  sample(seconds, fadeElapsed = this.fade, loop = false) {
    const clip = this.clips[this.key];
    this.time = loop ? seconds % clip.duration : MathUtils.clamp(seconds, 0, clip.duration);
    for (const { bone, pos, rot } of this.joints) {
      bone.position.copy(pos);
      bone.quaternion.copy(rot);
    }
    for (const { target, curve } of clip.tracks) target.fromArray(curve.evaluate(this.time));
    const oldWeight = this.fade > 0 ? 1 - MathUtils.smoothstep(fadeElapsed, 0, this.fade) : 0;
    // A phase boundary can reset its clock while the same clip holds.
    if (!oldWeight) this.fade = 0;
    for (const j of this.joints) {
      if (oldWeight) {
        j.bone.position.lerp(j.fromPos, oldWeight);
        j.bone.quaternion.slerp(j.fromRot, oldWeight);
      }
      j.previousPos.copy(j.bone.position);
      j.previousRot.copy(j.bone.quaternion);
    }
  }

  layerSniff(seconds, weight) {
    if (weight <= 0 || !this.sniff.length) return;
    const t = seconds % this.clips.sniff.duration;
    for (const { target, curve, start } of this.sniff) {
      if (target.isQuaternion) {
        this.dq.fromArray(curve.evaluate(t)).premultiply(start).slerp(this.identity, 1 - weight);
        target.multiply(this.dq);
      } else {
        target.addScaledVector(this.dp.fromArray(curve.evaluate(t)).sub(start), weight);
      }
    }
  }
}
