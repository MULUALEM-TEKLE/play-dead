import { Ray, Vector3 } from 'three';

const hz = 120;
const mm = m => Math.round(m*1e6)/1000;
const planted = [
  [1.36,3.16], [3.65,8.53], [8.95,10.31,'L'], [9.34,10.31,'R'],
];

// A wing can travel several centimetres per half frame. Report travel as
// well as the discontinuity in that travel (second difference) in world mm.
export function measureJoints(bones, pose) {
  if (!bones.length) throw new Error('Missing joints');
  const origin = () => bones.map(() => new Vector3());
  let last = origin(), older = origin(), current = origin();
  const shift = new Vector3(), prior = new Vector3();
  const peaks = { travel:0, jump:0, headJump:0, plantedDrift:0 };
  const worst = {};
  const holds = planted.map(([start,stop,side]) => ({
    start, stop, refs:new Map(), indices:bones.flatMap((bone,i) =>
      /_(Foot|Toe)/.test(bone.name) && (!side || bone.name.includes('_'+side+'_')) ? [i] : []),
  }));
  if (holds.some(h => !h.indices.length)) throw new Error('Missing planted feet');
  function peak(metric, value, bone, t) {
    if (!Number.isFinite(value)) throw new Error('Nonfinite pose at ' + t);
    if (value > peaks[metric]) {
      peaks[metric] = value;
      worst[metric] = { bone, t };
    }
  }
  const samples = hz*12+1;
  for (let j=0; j<samples; ++j) {
    const t = j/hz;
    pose(t);
    for (let i=0; i<bones.length; ++i) {
      const b = bones[i];
      current[i].setFromMatrixPosition(b.matrixWorld);
      if (j===0) continue;
      shift.subVectors(current[i],last[i]);
      peak('travel',shift.length(),b.name,t);
      if (j<2) continue;
      prior.subVectors(last[i],older[i]);
      const head = /Head|Eye|Jaw/.test(b.name);
      peak(head?'headJump':'jump',shift.distanceTo(prior),b.name,(j-1)/hz);
    }
    for (const {start,stop,refs,indices} of holds) {
      if (t<start || t>stop) continue;
      for (const i of indices) {
        if (!refs.has(i)) refs.set(i,current[i].clone());
        peak('plantedDrift',current[i].distanceTo(refs.get(i)),bones[i].name,t);
      }
    }
    [older,last,current] = [last,current,older];
  }
  return { samples, joints:bones.length, hz, travelMm:mm(peaks.travel), jumpMm:mm(peaks.jump),
    headJumpMm:mm(peaks.headJump), plantedDriftMm:mm(peaks.plantedDrift), worst };
}

// Test both flanks, including the outer thigh as it steps underneath
// the folded wing. Exclude the shared skin at the shoulder seam.
function checkFold(mesh, wing, tail) {
  const { index, attributes:{ position, region } } = mesh.geometry;
  const body = new Set(), triangles = [];
  const points = Array.from({length:position.count}, () => new Vector3());
  const free = wing.filter(i => region.getW(i) > 0.99);
  const ray = new Ray(), hit = new Vector3();
  for (let i=0; i<index.count; i+=3) {
    const ids = [index.getX(i),index.getX(i+1),index.getX(i+2)];
    if (ids.some(j => region.getX(j) || region.getY(j) || region.getZ(j) || region.getW(j) || tail.has(j))) continue;
    ids.forEach(j => body.add(j));
    triangles.push(ids.map(j => points[j]));
  }
  if (!free.length || !triangles.length) throw new Error('Missing wing or torso');
  return t => {
    const bins = new Map();
    const row = p => Math.floor(p.y*40);
    for (const i of body) mesh.getVertexPosition(i,points[i]).applyMatrix4(mesh.matrixWorld);
    for (const tri of triangles) {
      const [a,b,c] = tri;
      const end = Math.max(row(a),row(b),row(c));
      for (let j=Math.min(row(a),row(b),row(c)); j<=end; ++j) {
        if (!bins.has(j)) bins.set(j,[]);
        bins.get(j).push(tri);
      }
    }
    for (const i of free) {
      mesh.getVertexPosition(i,ray.origin).applyMatrix4(mesh.matrixWorld);
      ray.direction.set(Math.sign(position.getX(i)),0,0);
      const faces = bins.get(row(ray.origin));
      if (!faces) continue;
      for (const [a,b,c] of faces) {
        if (ray.intersectTriangle(a,b,c,false,hit)) throw new Error('Wing inside body at ' + t + ', vertex ' + i);
      }
    }
    return free.length;
  };
}

export function measureActor(actor) {
  const { mesh } = actor;
  const pose = t => actor.set(t);
  const bones = mesh.skeleton.bones;
  const main = measureJoints(bones,pose);
  const surprised = measureJoints(bones,t=>actor.set(t,5.88));
  const {region} = mesh.geometry.attributes;
  const p = new Vector3();
  let minWing = Infinity, height = -Infinity, minTail = Infinity;
  const wing = [], tail = new Set();
  const attr = mesh.geometry.attributes.skinIndex;
  for (let i=0; i<region.count; i++) {
    if (region.getW(i) > 0.5) wing.push(i);
    if (bones[attr.getX(i)].name.startsWith('BN_Tai_')) tail.add(i);
  }
  const y = i => mesh.getVertexPosition(i,p).applyMatrix4(mesh.matrixWorld).y;
  const clearance = checkFold(mesh,wing,tail);
  let testedVertices = 0;
  for (let i=0; i<=360; i++) {
    const state = pose(i/30);
    if (state.fold > 0) testedVertices += clearance(i/30);
    for (const id of wing) minWing = Math.min(minWing,y(id));
    for (const id of tail) minTail = Math.min(minTail,y(id));
  }
  pose(3.03);
  for (let i=0; i<region.count; ++i) height = Math.max(height,y(i));
  const first = bones.map(b=>b.matrixWorld.clone());
  pose(0.34);
  pose(3.03);
  const repeat = bones.every((b,i)=>first[i].equals(b.matrixWorld));
  if (!repeat || !testedVertices || !tail.size || main.joints !== 64 ||
      ![height,minWing,minTail].every(Number.isFinite) || actor.stats.triangles > 40000) throw new Error('Incomplete rig check');
  if (pose(7.49).peck < 0.99 || actor.set(7.49,5.88).peck > 0.01) throw new Error('Blink response failed');
  return { main, surprised, repeat, testedVertices, heightMm:mm(height), minWingMm:mm(minWing), minTailMm:mm(minTail) };
}
