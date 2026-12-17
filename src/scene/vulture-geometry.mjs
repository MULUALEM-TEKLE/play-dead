import * as T from 'three';

const { smoothstep, clamp } = T.MathUtils;
const vec = (x,y,z) => new T.Vector3(x,y,z);
const key = p => [p.x,p.y,p.z].map(x=>Math.round(x*50000)).join(',');
const position = bone => bone.getWorldPosition(vec());

function skinBetween(a,b,t) {
  const weights = new Map();
  for (const [corner,blend] of [[a,1-t],[b,t]]) {
    for (const [index,w] of corner.weights) weights.set(index,(weights.get(index) ?? 0)+w*blend);
  }
  return [...weights].sort((a,b)=>b[1]-a[1]).slice(0,4);
}

// Weld the topology for smoothing but keep the two UVs of every atlas seam.
// Limit refinement to complete islands, leaving the thin feather cards alone.
function regions(vertices, triangles) {
  const welded = new Map();
  const parents = vertices.map((p,i) => {
    const hash = key(p.pos);
    if (!welded.has(hash)) welded.set(hash,i);
    return welded.get(hash);
  });
  function root(i) {
    while (parents[i] !== i) i = parents[i] = parents[parents[i]];
    return i;
  }
  for (const [a,b,c] of triangles) {
    parents[root(b)] = root(a);
    parents[root(c)] = root(a);
  }
  const heads = new Set(), feet = new Set(), body = new Set();
  vertices.forEach((v,i) => {
    if (/Head|Jaw|Eye/.test(v.bone)) heads.add(root(i));
    if (/Thigh/.test(v.bone)) body.add(root(i));
    if (/Toe/.test(v.bone)) feet.add(root(i));
  });
  vertices.forEach((v,i) => {
    v.body = body.has(root(i));
    v.level = heads.has(root(i)) ? 2 : feet.has(root(i)) || v.body ? 1 : 0;
  });
}

function subdivide(vertices, triangles, level) {
  const edges = new Map(), neighbours = new Map(), split = [];
  function mid(i,j) {
    const a = vertices[i], b = vertices[j];
    const id = Math.min(i,j) * 65536 + Math.max(i,j);
    if (edges.has(id)) return edges.get(id);
    const m = vertices.length;
    vertices.push({ pos:a.pos.clone().lerp(b.pos,0.5), uv:a.uv.clone().lerp(b.uv,0.5),
      weights:skinBetween(a,b,0.5), level:a.level, body:a.body });
    edges.set(id,m);
    return m;
  }
  for (const face of triangles) {
    const [a,b,c] = face;
    if (vertices[a].level < level) {
      split.push(face);
      continue;
    }
    const ab = mid(a,b), bc = mid(b,c), ca = mid(c,a);
    split.push([a,ab,ca],[b,bc,ab],[c,ca,bc],[ab,bc,ca]);
  }
  for (const face of split) {
    if (vertices[face[0]].level < level) continue;
    for (const i of face) {
      const id = key(vertices[i].pos);
      if (!neighbours.has(id)) neighbours.set(id,new Map());
      for (const j of face) if (i !== j) neighbours.get(id).set(key(vertices[j].pos),vertices[j].pos);
    }
  }
  for (const v of vertices) {
    if (v.level < level) continue;
    const points = neighbours.get(key(v.pos));
    if (!points) continue;
    const avg = vec();
    for (const p of points.values()) avg.add(p);
    // A light pass on the bill keeps the hook and the lip edge sharp.
    const amount = v.body ? 0.58 : v.level === 1 ? 0.33 : 0.64 - 0.28*smoothstep(v.pos.z,0.52,0.59);
    v.pos = v.pos.clone().lerp(avg.divideScalar(points.size),amount);
  }
  return split;
}

function seamNormals(geo, vertices) {
  geo.computeVertexNormals();
  const normal = geo.attributes.normal;
  const normals = new Map();
  vertices.forEach((v,i) => {
    if (v.level === 0) return;
    const id = key(v.pos);
    if (!normals.has(id)) normals.set(id,vec());
    normals.get(id).add(vec().fromBufferAttribute(normal,i));
  });
  vertices.forEach((v,i) => {
    if (!v.level) return;
    const n = normals.get(key(v.pos)).normalize();
    normal.setXYZ(i,n.x,n.y,n.z);
  });
}

// Round only the exposed edges of the long primaries. Both sides of the
// feather use the same curve rule. Splitting interior edges would cost
// several times as many triangles without changing the silhouette.
function roundTips(vertices, triangles) {
  const edges = new Map(), neighbours = new Map();
  const id = (a,b) => Math.min(a,b)*65536+Math.max(a,b);
  for (const face of triangles) {
    for (let i=0; i<3; i++) {
      const a = face[i], b = face[(i+1)%3];
      if (Math.min(vertices[a].pos.y, vertices[b].pos.y) < 1.125) continue;
      const key = id(a,b);
      edges.set(key, edges.has(key) ? null : [a,b]);
    }
  }
  for (const edge of edges.values()) {
    if (!edge) continue;
    for (const i of edge) {
      if (!neighbours.has(i)) neighbours.set(i,[]);
      neighbours.get(i).push(edge[0] === i ? edge[1] : edge[0]);
    }
  }
  function split(a,b,c) {
    const u = vertices[a], v = vertices[b];
    const prev = neighbours.get(a).find(j => j !== b) ?? a;
    const next = neighbours.get(b).find(j => j !== a) ?? b;
    const lift = u.pos.clone().add(v.pos).sub(vertices[prev].pos).sub(vertices[next].pos);
    lift.multiplyScalar(0.065).clampLength(0,u.pos.distanceTo(v.pos)*0.12);
    const mid = vertices.length;
    vertices.push({ ...u, pos:u.pos.clone().lerp(v.pos,0.5).add(lift), uv:u.uv.clone().lerp(v.uv,0.5),
      weights:skinBetween(u,v,0.5) });
    return [[a,mid,c],[mid,b,c]];
  }
  const result = [];
  function refineFace(face) {
    for (let i=0; i<3; i++) {
      const a = face[i], b = face[(i+1)%3];
      if (!edges.get(id(a,b))) continue;
      for (const part of split(a,b,face[(i+2)%3])) refineFace(part);
      return;
    }
    result.push(face);
  }
  for (const face of triangles) refineFace(face);
  return result;
}

// Corrective in the raised wing's bind space. Contract the fan along its
// span, wrap the coverts around the rib cage, then overlap the primaries
// above the tail. The shoulder remains a hinge on the original skeleton.
function folded(p, pivot, sign) {
  const x = (p.x-pivot.x)*sign, y = p.y-pivot.y;
  const span = clamp(0.36*x+0.933*y,0,1.23);
  const chord = p.z - 0.143 - 0.21*span;
  const end = smoothstep(span,0.32,1.19);
  const thickness = x - (0.34*(1-Math.exp(-5*span)) + 0.07*span - 0.24*chord);
  // Give the trailing edge room over the thigh as it steps back.
  const thigh = smoothstep(-chord,0.10,0.31)*smoothstep(span,0.21,0.48)*(1-smoothstep(span,0.65,0.85));
  const side = 0.166 + 0.072*thigh + 0.025*Math.sin(span*4.2) - 0.102*end - 0.022*smoothstep(span,0.31,0.62)
    + thickness*0.28 - 0.57*chord*chord - 0.13*Math.max(0,chord);
  const pin = vec(sign*Math.max(0.015,side),0.407 + (0.56 - 0.40*end)*chord + 0.22*end,
    0.239 - 0.58*span + 0.02*chord);
  return pin.sub(pivot).applyAxisAngle(vec(1,0,0),Math.PI/2)
    .applyAxisAngle(vec(0,0,1),-sign*21*Math.PI/180).add(pivot);
}

// Trace the trailing edge through successive sections of the raised wing.
// Each extra vane uses the underlying edge's interpolated skin weights, so
// it rides the flight clips as well as the corrective when the fan closes.
function secondaries(vertices, triangles, pivot) {
  let cards = 0;
  for (const sign of [-1,1]) {
    const shoulder = pivot[sign>0?'L':'R'];
    const span = p => 0.36*(p.x-shoulder.x)*sign + 0.933*(p.y-shoulder.y);
    const surface = triangles.filter(face => face.every(i => {
      const v = vertices[i];
      return v.pos.x*sign>0 && v.bone?.startsWith('BN_Wing_');
    }));
    function edge(s) {
      let result;
      for (const tri of surface) {
        for (let i=0; i<3; i++) {
          const a = vertices[tri[i]], b = vertices[tri[(i+1)%3]];
          const u = span(a.pos), v = span(b.pos);
          if (u>=s || v<s) continue;
          const t = (s-u)/(v-u);
          const point = a.pos.clone().lerp(b.pos,t);
          if (result && result.pos.z <= point.z) continue;
          result = { pos:point, weights:skinBetween(a,b,t) };
        }
      }
      return result;
    }
    for (let j=0; j<21; j++) {
      const s = 0.19+j*0.024 + 0.004*Math.sin(1.91*j+sign);
      const anchor = edge(s);
      if (!anchor) continue;
      const start = vertices.length;
      const sweep = 0.03 + 0.048*s + 0.008*Math.cos(0.7*j-sign);
      const plume = 0.016 + 0.009*Math.sin(2.6*j+sign);
      for (const [t,width] of [[0,0.009],[0.49,0.022],[0.83,0.016],[0.96,0.007],[1,0]]) {
        for (const d of width ? [-1,1] : [0]) {
          const along = (t-0.57)*sweep + width*d;
          const point = anchor.pos.clone().add(vec(sign*(along*0.42-0.017*(1-t)),
            along*0.91, 0.087-(0.087+plume)*t+0.005*d));
          vertices.push({ pos:point, weights:anchor.weights, level:0, card:1+0.2*Math.sin(4.3*j+sign),
            uv:new T.Vector2((d+1)/2,t) });
        }
      }
      for (let j=0; j<7; j++) {
        const i = start+j;
        triangles.push(j%2 ? [i+1,i,i+2] : [i,i+1,i+2]);
      }
      cards++;
    }
  }
  return cards;
}

export function refine(mesh) {
  const { geometry:source, skeleton } = mesh;
  const { position:pos, uv, skinIndex, skinWeight } = source.attributes;
  // Undo the packer's position quantisation before working in metres.
  const vertices = [];
  for (let i=0; i<pos.count; ++i) {
    const weights = [];
    for (let j=0; j<4; ++j) {
      const weight = skinWeight.getComponent(i,j);
      if (weight > 0) weights.push([skinIndex.getComponent(i,j),weight]);
    }
    vertices.push({ pos:mesh.getVertexPosition(i,vec()), uv:new T.Vector2().fromBufferAttribute(uv,i),
      weights, bone:skeleton.bones[weights[0][0]].name });
  }
  const names = skeleton.bones.map(b=>b.name);
  const bone = name => skeleton.bones[names.indexOf(name)];
  const pivot = { L:position(bone('BN_Wing_L_01')), R:position(bone('BN_Wing_R_01')) };
  let triangles = [];
  for (let i=0; i<source.index.count; i+=3) triangles.push(Array.from(source.index.array.subarray(i,i+3)));
  regions(vertices,triangles);
  triangles = roundTips(vertices,triangles);
  const cards = secondaries(vertices,triangles,pivot);
  // The original eyes are painted on the head. Keep that skin still under
  // the new spheres and round out the crown above the orbit.
  const headIndex = names.indexOf('Bip01_Head');
  const centre = position(skeleton.bones[headIndex]);
  for (const vertex of vertices) {
    if (vertex.body) {
      const p = vertex.pos;
      const chest = smoothstep(p.z,-0.11,0.085)*(1-smoothstep(p.z,0.17,0.27)) *
        (1-smoothstep(Math.abs(p.x),0.15,0.23));
      p.x += (p.x-centre.x)*0.105*chest;
      p.y -= 0.031*(1-smoothstep(p.y,0.26,0.37))*chest;
    }
    if (vertex.level !== 2) continue;
    for (const pair of vertex.weights) if (names[pair[0]].includes('Eye')) pair[0] = headIndex;
    const p = vertex.pos;
    const crown = smoothstep(p.y,0.416,0.483) * (1-smoothstep(p.z,0.515,0.562));
    p.y += 0.006*crown;
    p.x += 0.09*(p.x-centre.x)*crown;
  }
  triangles = subdivide(vertices,triangles,1);
  triangles = subdivide(vertices,triangles,2);
  const points = [], uvs = [], indices = [], weights = [], fold = [], zones = [];
  const geo = new T.BufferGeometry();
  for (const vertex of vertices) {
    const p = vertex.pos;
    points.push(p.x,p.y,p.z);
    uvs.push(vertex.uv.x,vertex.uv.y);
    const total = vertex.weights.reduce((s,[,w])=>s+w,0);
    let wing = 0, ruff = 0, tail = 0;
    for (let j=0; j<4; ++j) {
      const [index,w] = vertex.weights[j] ?? [0,0];
      indices.push(index);
      weights.push(w/total);
      if (names[index].startsWith('BN_Wing_')) wing += w/total;
      if (names[index].startsWith('BN_Tai_')) tail += w/total;
      if (/Spine2|Neck/.test(names[index])) ruff += w/total;
    }
    const sign = p.x > centre.x ? 1 : -1;
    const shape = wing ? folded(p,pivot[sign>0?'L':'R'],sign).sub(p).multiplyScalar(wing) : vec();
    shape.x -= (p.x-centre.x)*tail*0.26*smoothstep(-p.z,0.10,0.32);
    fold.push(shape.x,shape.y,shape.z);
    zones.push(vertex.level===2 ? 1:0, vertex.card ? -vertex.card : vertex.level===1 && !vertex.body ? 1:0,
      vertex.level ? 0 : ruff*smoothstep(p.z,0.18,0.24), wing);
  }
  geo.setAttribute('position',new T.Float32BufferAttribute(points,3));
  geo.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  geo.setAttribute('skinIndex',new T.Uint16BufferAttribute(indices,4));
  geo.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
  geo.setAttribute('region',new T.Float32BufferAttribute(zones,4));
  geo.setIndex(triangles.flat());
  seamNormals(geo,vertices);
  geo.morphTargetsRelative = true;
  geo.morphAttributes.position = [new T.Float32BufferAttribute(fold,3)];
  const foldedGeo = new T.BufferGeometry();
  foldedGeo.setAttribute('position',new T.Float32BufferAttribute(points.map((n,i)=>n+fold[i]),3));
  foldedGeo.setIndex(geo.index);
  foldedGeo.computeVertexNormals();
  const n = geo.attributes.normal.array;
  geo.morphAttributes.normal = [new T.Float32BufferAttribute(
    foldedGeo.attributes.normal.array.map((x,i)=>zones[(i/3|0)*4+3]>0 ? x-n[i] : 0),3)];
  foldedGeo.dispose();
  mesh.geometry = geo;
  mesh.updateMorphTargets();
  skeleton.calculateInverses();
  source.dispose();
  return { cards, triangles:triangles.length };
}
