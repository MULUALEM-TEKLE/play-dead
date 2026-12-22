/**
 * Broken granite with a separate overhanging mantle. The sides follow a set
 * of fracture planes. Shared rings around each shoulder join a single centre
 * vertex without a UV seam. All surface maps are in world coordinates.
 */
import * as THREE from 'three';
import { fbm2D, groundHeight, makeRng, noise2D, riverCenter, riverHalfWidth } from './valley-geo.mjs';

function buildStones(rocks, textures) {
  const positions = [], surface = [], indices = [];

  for (const rock of rocks) {
    const rng = makeRng(Math.floor(rock.x*87361 + rock.z*8191));
    const { x, y, z, rx, ry, rz, rotY, isPerch, inRiver } = rock;
    const near = z > -18 && z < 26;
    const sides = near ? 54 : 22;
    const joints = 5 + Math.floor(rng() * 4);
    const cuts = Array.from({ length: joints }, (_, i) => {
      const angle = (i + rng() * 0.58) * Math.PI * 2 / joints;
      return [Math.cos(angle), Math.sin(angle), 0.67 + rng() * 0.28, (rng() - 0.5) * 0.38];
    });
    const skew = 0.08 + rng() * 0.23;
    const tilt = isPerch ? 0.048 : 0.06 + rng() * 0.18;
    const depth = Math.min(0.29, 0.087 + 0.145 * ry) * (0.85 + rng() * 0.41) * (isPerch ? 0.72 : 1);
    const hasCap = !inRiver || y + ry > 0.51;
    const load = inRiver ? Math.min(1, (y + ry - 0.27) * 2.7) : 1;
    const capDepth = depth * load;
    const tint = 0.58 + rng() * 0.63;
    const sn = Math.sin(rotY), cs = Math.cos(rotY);
    const flake = rng() * 2.5;
    // A joint can cut into one shoulder of a boulder, leaving a shallow notch.
    function shape(a, level) {
      const ca = Math.cos(a), sa = Math.sin(a);
      let r = 1.34;
      for (const [u,v,w,s] of cuts) {
        const d = ca * u + sa * v;
        if (d > 0) r = Math.min(r, (w + s * level) / d);
      }
      return r * (1 + 0.052 * Math.sin(a * 3 + flake)
        - 0.14 * Math.exp(-((Math.sin(a - flake) * 6) ** 2)));
    }
    function vertex(u, h, v, snow, occlusion) {
      const wx = x + u * rx * cs - v * rz * sn;
      const wz = z + u * rx * sn + v * rz * cs;
      positions.push(wx, y + h * ry, wz);
      surface.push(snow, occlusion, tint, y + h * ry - groundHeight(wx, wz));
    }
    function ring(previous, first) {
      for (let i = 0; i < sides; i++) {
        const j = (i + 1) % sides;
        const a = previous + i, b = previous + j, c = first + i, d = first + j;
        indices.push(a,b,c, c,b,d);
      }
    }
    // Sample in the cap's local plane, including the centre, so powder
    // stays smooth where the radial mesh converges.
    function drift(u,v) {
      return 0.105 * noise2D(1.48*u - z,1.48*v - x)
        + 0.085 * fbm2D(2.8*u + x,2.8*v + z,4);
    }
    function layer(rows, powder) {
      const start = positions.length / 3;
      const crown = powder ? capDepth / ry + drift(0,0) : 0;
      vertex(-crown*skew, 0.86 + crown, 0.09*crown, +powder, 1);
      for (const [j, row] of rows.entries()) {
        const first = positions.length / 3;
        const [reach, level, edge, ao] = row;
        for (let i = 0; i < sides; i++) {
          const a = i * Math.PI * 2 / sides;
          const ca = Math.cos(a), sa = Math.sin(a);
          const w = noise2D(ca * 2.5 + x, sa * 2.5 + z);
          const sag = noise2D(ca * 1.6 - z, sa * 1.6 - x);
          const overhang = isPerch
            ? 0.95 + 0.07*sag + 0.06*w + 0.05*ca
            : 0.94 + 0.11*sag + 0.07*w + 0.04*ca;
          const rad = shape(a, powder ? 0.56 : level) * reach;
          const r = rad * (powder ? overhang : 1);
          let u = r * ca;
          let v = r * sa;
          const top = 0.86 + tilt * u - 0.13 * v - (isPerch ? 0.10 : 0.24) * Math.max(0, u - 0.18);
          const shoulder = (0.22 * sag + 0.07 * w) * reach;
          let h;
          if (powder) {
            h = top + (level - 0.86) * (1 + 0.61 * w) + edge * capDepth / ry;
            h += drift(u,v) + (0.079*sag + 0.075*w)*reach**3;
            if (isPerch) h += 0.036*reach**2 - 0.12*v;
          } else {
            h = level + (top - 0.86) * (level > 0 ? 1 : 0.42) + shoulder * edge;
            const chip = fbm2D(u * 5 + z + h * 1.75, v * 5 - x - h * 2.25, 3);
            h += 0.075 * chip;
            u += ca * chip * 0.064;
            v += sa * chip * 0.064;
          }
          u += (0.86 - h) * skew;
          v -= (0.86 - h) * 0.09;
          vertex(u,h,v,+powder, powder || hasCap ? ao : 1);
        }
        if (!j) {
          for (let i = 0; i < sides; i++) indices.push(start, first + (i + 1) % sides, first + i);
        } else ring(first - sides, first);
      }
    }

    layer([
      [0.36, 0.85, 0.06, 0.62], [0.62, 0.82, 0.20, 0.52], [0.80, 0.73, 0.46, 0.38],
      [0.94, 0.56, 0.82, 0.30], [1.0, 0.41, 1, 0.70], [1.01, 0.25, 1, 0.96],
      [1.03, 0.04, 0.86, 1], [1.08, -0.11, 0.91, 0.82], [1.05, -0.45, 0.84, 0.68],
      [0.94, -1.32, 0.36, 0.37],
    ], false);
    if (hasCap) layer([
      // The snow lies on the shoulder of the stone and rounds off inside it.
      [0.24, 0.86, 1.01, 1], [0.45, 0.85, 1, 1], [0.61, 0.82, 0.96, 1],
      [0.74, 0.77, 0.88, 1], [0.84, 0.70, 0.74, 1], [0.91, 0.63, 0.54, 1],
      [0.95, 0.575, 0.33, 0.95], [0.965, 0.53, 0.12, 0.85], [0.95, 0.50, -0.08, 0.7],
      [0.84, 0.50, -0.40, 0.5],
    ], true);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
  geo.setAttribute('surface', new THREE.Float32BufferAttribute(surface,4));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({ roughness: 0.83, envMapIntensity: 0.14 });
  mat.shadowSide = THREE.DoubleSide;
  mat.onBeforeCompile = shader => {
    shader.uniforms.uRock = { value: textures.rock };
    shader.uniforms.uNormal = { value: textures.rockN };
    shader.uniforms.uCliff = { value: textures.cliff };
    shader.uniforms.uRelief = { value: textures.relief };
    const varying = 'varying vec4 vSurface;\nvarying vec3 vPositionW, vNormalW;\n';
    shader.vertexShader = varying + 'attribute vec4 surface;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', `
        #include <begin_vertex>
        vSurface = surface;
        vNormalW = normal;
        vPositionW = position;`);
    shader.fragmentShader = varying + `
      uniform sampler2D uRock, uNormal, uCliff, uRelief;
      vec3 triTexture(sampler2D img, vec3 p, vec3 w) {
        return texture2D(img,p.zy).rgb * w.x + texture2D(img,p.xz).rgb * w.y + texture2D(img,p.xy).rgb * w.z;
      }
    ` + shader.fragmentShader
      .replace('#include <color_fragment>', `
        vec3 n = normalize(vNormalW);
        float cap = 0.;
        vec3 w = pow(abs(n), vec3(5.));
        w /= max(dot(w,vec3(1.)),0.001);
        vec3 p = vPositionW * 0.52;
        float wet = 1. - smoothstep(0.005,0.25,vPositionW.y);
        vec3 granite = triTexture(uRock,p,w);
        vec3 joints = triTexture(uCliff,p * vec3(0.86,1.4,0.86) + 1.51,w);
        float mineral = dot(joints,vec3(0.33));
        float flecks = texture2D(uCliff, vPositionW.xz*2.2).r;
        float streak = texture2D(uRock, vPositionW.xy * vec2(2.7,4.4)).g;
        granite *= 0.64 + 0.92*streak;
        granite *= (0.086 + mineral * 0.77) * vSurface.z * (1.-0.72*wet);
        float frost = smoothstep(0.44,0.81,n.y + mineral * 0.46) * smoothstep(0.29,0.57,vPositionW.y);
        granite += frost * vec3(0.075,0.115,0.17);
        vec3 ice = vec3(0.82,0.9,.98) * (0.72 + 0.10*mineral + 0.12*flecks + 0.42*texture2D(uRelief,vPositionW.xz*0.71).b);
        ice *= 0.35 + 0.65*smoothstep(-0.36,1.0,n.y + 0.44*n.x - 0.52*n.z);
        // Below the cap, powder sticks to each ledge and is packed at the foot.
        float clods = texture2D(uRelief,vPositionW.xz*1.3 + vPositionW.y*.7).b + .6*texture2D(uCliff,vPositionW.xy*1.9 + vPositionW.z).g;
        float dry = smoothstep(0.16,0.40,vPositionW.y);
        cap = max(smoothstep(0.50,0.66,n.y + 0.75*(clods - 0.62)), smoothstep(0.17,0.05,vSurface.w - 0.30*(clods - 0.55))) * dry;
        cap = max(cap, smoothstep(0.35,0.65,vSurface.x + 0.5*(clods - 0.62)));
        diffuseColor.rgb = mix(granite, ice, cap) * mix(vSurface.y, 1., .35*cap);
      `)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = mix(0.81 - 0.59 * wet, 0.71, cap);
      `)
      .replace('#include <normal_fragment_maps>', `
        vec2 dx = texture2D(uNormal,p.zy).xy * 2. - 1.;
        vec2 dy = texture2D(uNormal,p.xz).xy * 2. - 1.;
        vec2 dz = texture2D(uNormal,p.xy).xy * 2. - 1.;
        vec3 perturb = w.x * vec3(0.,dx.y,dx.x) + w.y * vec3(dy.x,0.,dy.y) + w.z * vec3(dz,0.);
        // Fine grain for the stones beside the player.
        vec2 gx = texture2D(uNormal,p.zy*4.7).xy * 2. - 1., gz = texture2D(uNormal,p.xy*4.7).xy * 2. - 1.;
        perturb += 0.55 * (w.x * vec3(0.,gx.y,gx.x) + w.z * vec3(gz,0.));
        vec3 a = texture2D(uRelief,vPositionW.xz*0.71).rgb - .5, b = texture2D(uRelief,vPositionW.xy*0.71).rgb - .5;
        perturb = mix(perturb, 24.*(vec3(a.r,0.,-a.g)*w.y + vec3(b.r,b.g,0.)*w.z) + 22.*vec3(1.,0.,1.)*0.4*a.b*w.y, cap);
        normal = normalize(mat3(viewMatrix) * (n + perturb * mix(0.85,0.062,cap)));
      `);
  };
  const mesh = new THREE.Mesh(geo,mat);
  mesh.name = 'GraniteAndCornices';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * Build a few snow-dusted fallen spruce deadwood logs near the riverbank for rich foreground scale.
 */
function buildFallenLogs() {
  const group = new THREE.Group();
  group.name = 'ValleyFallenLogs';
  const disposables = [];

  // Tapered gnarled deadwood logs partially buried in snowbanks (no blunt flat ends!)
  const logSpecs = [
    { z: -9.5, side: -1, bankOff: 1.9, len: 5.8, rad: 0.20, yaw: -0.68 },
    { z: -24.0, side: 1, bankOff: 2.8, len: 5.4, rad: 0.19, yaw: 0.95 },
  ];

  const logMat = new THREE.MeshStandardMaterial({
    color: '#3f322a',
    roughness: 0.90,
    metalness: 0.0,
  });
  logMat.customProgramCacheKey = () => 'valley-snow-log-v1';
  logMat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 vLogN; varying vec3 vLogP;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         vec4 wpLog = modelMatrix * vec4(transformed, 1.0);
         vLogP = wpLog.xyz;
         vLogN = normalize(mat3(modelMatrix) * objectNormal);`,
      );
    shader.fragmentShader =
      'varying vec3 vLogN; varying vec3 vLogP;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float snowTop = smoothstep(0.45, 0.72, normalize(vLogN).y + 0.14 * sin(vLogP.x * 3.1 + vLogP.z * 2.7));
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.90, 0.94, 0.98), snowTop);`,
      );
  };
  disposables.push(logMat);

  for (const s of logSpecs) {
    const x = riverCenter(s.z) + s.side * (riverHalfWidth(s.z) + s.bankOff);
    const y = groundHeight(x, s.z) + s.rad * 0.45;
    const geo = new THREE.CylinderGeometry(s.rad * 0.72, s.rad * 1.05, s.len, 10, 6);
    geo.rotateZ(Math.PI * 0.5);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const bump = 0.03 * Math.sin(px * 4.5 + pz * 7.0);
      pos.setXYZ(i, px, py + bump + Math.sin(px * 0.6) * 0.06, pz + bump);
    }
    geo.computeVertexNormals();
    const mesh = new THREE.Mesh(geo, logMat);
    mesh.position.set(x, y, s.z);
    mesh.rotation.y = s.yaw;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
    disposables.push(geo);
  }

  return { group, disposables };
}

// Dried sedge at the waterline and thin willow shoots surviving the drifts.
// Curve the stems in 3D and taper them below a pixel at the tip.
function buildUnderstory() {
  const rng = makeRng(608611);
  const points = [], colors = [], indices = [];
  function stem(path, radius, color, steps, seedHead = false) {
    const offset = points.length / 3;
    const axis = path(1).sub(path(0)).normalize();
    const side = new THREE.Vector3(0,0,1).cross(axis).normalize();
    const cross = side.clone().cross(axis);
    for (let i = 0; i <= steps; i++) {
      const t = i/steps;
      const p = path(t);
      const r = radius * (seedHead ? Math.sin(Math.PI*t)**0.48 : 1 - 0.86*t);
      for (let j = 0; j < 3; j++) {
        const ang = j * Math.PI * 2/3;
        const v = p.clone().addScaledVector(side,r*Math.cos(ang)).addScaledVector(cross,r*Math.sin(ang));
        points.push(v.x,v.y,v.z);
        const intensity = (0.42+0.58*t)*(0.71+0.29*rng());
        colors.push(color.r*intensity,color.g*intensity,color.b*intensity);
        const a = offset + i*3+j;
        const b = offset + i*3 + (j+1)%3;
        if (i < steps) indices.push(a,a+3,b, b,a+3,b+3);
      }
    }
  }
  function clump(x,z,h,woody) {
    const count = woody ? 9 : 19;
    for (let j = 0; j < count; j++) {
      const a = rng()*Math.PI*2;
      const len = h * (0.4 + 0.8*rng());
      const spread = len * (0.15 + rng()*1.05);
      const wx = x + Math.cos(a)*spread*0.47;
      const wz = z + Math.sin(a)*spread*0.47;
      const root = new THREE.Vector3(wx,groundHeight(wx,wz)-0.11,wz);
      const arm = new THREE.Vector3(Math.cos(a)*spread,len+0.12,Math.sin(a)*spread);
      const bend = new THREE.Vector3(0.19*len,woody ? 0.06*len : -0.68*spread,0.04*len);
      const tint = new THREE.Color(woody ? '#633c2e' : rng() < 0.55 ? '#986138' : '#c19861');
      const path = t => root.clone().addScaledVector(arm,t).addScaledVector(bend,t*t);
      stem(path,woody ? 0.014 : 0.0078,tint,5);
      if (woody) {
        for (let k = 0; k < 4; k++) {
          const start = path(0.35+k*0.13);
          const offset = new THREE.Vector3(rng()-0.5,0.25+rng()*0.43,rng()-0.5).multiplyScalar(len*0.64);
          stem(t => start.clone().addScaledVector(offset,t).addScaledVector(bend,t*t*0.3),0.007,tint,3);
        }
      } else if (j % 5 === 0) {
        stem(t => path(0.88+0.14*t),0.0058,tint,4,true);
      }
    }
  }
  for (const side of [-1,1]) {
    for (let i=0; i<25; i++) {
      const z = rng()*53-34;
      if (side > 0 && z > -6 && z < 4.5) continue;
      const x = riverCenter(z) + side*(riverHalfWidth(z) + 0.48 + 1.5*rng());
      const woody = rng() < 0.28;
      clump(x,z,(woody ? 0.54 : 0.18) + rng()*0.31,woody);
    }
  }
  for (const [x,z,h,bush] of [
    [5.74,11.44,0.56,true], [5.62,11.79,0.33], [5.17,12.33,0.24],
    [5.65,-4.2,0.29,true], [5.91,-3.88,0.26], [4.65,-1.45,0.29],
    [4.59,-1.22,0.19], [4.36,1.69,0.22], [8.45,-1.14,0.29],
    [-14.2,3.79,0.81,true], [-14.9,3.47,0.33], [-14.43,3.3,0.36],
    [12.95,5.12,0.65,true], [12.44,4.67,0.42], [12.2,5.8,0.49],
    [10.33,-7.26,0.82,true], [11.43,-7.41,0.47,true], [8.77,-9.6,0.35],
    [-12.23,-1.18,0.66,true], [-10.55,-6.1,0.49,true],
    [7.95,11.67,0.67,true], [7.83,11.82,0.31], [7.35,12.34,0.22],
    [7.19,12.22,0.33], [7.26,12.14,0.18],
  ]) clump(x,z,h,bush);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points,3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#69584b', side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(geo,mat);
  mesh.name = 'WinterSedgeAndWillow';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

export function buildValleyProps(scene, rocks, textures) {
  const group = new THREE.Group();
  group.name = 'ValleyProps';
  const disposables = [];

  const stones = buildStones(rocks, textures);
  group.add(stones);
  disposables.push(stones.geometry, stones.material);

  const understory = buildUnderstory();
  group.add(understory);
  disposables.push(understory.geometry, understory.material);
  const logs = buildFallenLogs();
  group.add(logs.group);
  disposables.push(...logs.disposables);

  scene.add(group);

  return {
    group,
    rockCount: rocks.length,
    understory,
    dispose() {
      group.removeFromParent();
      for (const d of disposables) d?.dispose?.();
    },
  };
}
