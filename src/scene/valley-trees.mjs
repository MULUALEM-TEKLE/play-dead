/**
 * Deterministic places for the winter spruces of the valley (`--scene valley`).
 * valley-firs.mjs draws them.
 */

import {
  CLEARING_POS,
  bankDistance,
  groundHeight,
  makeRng,
  riverCenter,
  riverHalfWidth,
} from './valley-geo.mjs';

/**
 * Plan deterministic tree placements across three distance tiers:
 *   - Hero (near foreground banks & cathedral ring around the body clearing)
 *   - Midground (river bends, saplings and lower valley slopes)
 *   - Far impostors (upper mountain flanks and the far valley)
 */
export function planValleyForest() {
  const rng = makeRng(29341);
  const heroA = [];
  const heroB = [];
  const mid = [];
  const far = [];

  // Keep sightlines clear:
  //   1. River corridor itself (bankDistance < 1.9 m)
  //   2. Body clearing radius (9.5 m around CLEARING_POS)
  //   3. Wide-camera corridor & flight path to `down`
  //   4. Sun gap above clearing in `lying` view (azimuth toward +X, -Z!)
  function isBlocked(x, z, minBank = 2.0) {
    if (bankDistance(x, z) < minBank) return true;
    const cd = Math.hypot(x - CLEARING_POS.x, z - CLEARING_POS.z);
    // Wide open sky clearing around supine player (9.5 m radius) so `lying` sees clear sky & sun!
    if (cd < 9.5) return true;
    // Keep the `lying` camera upward sun sightline corridor (azimuth +6..+28 deg toward +X,-Z) open!
    const rx = x - CLEARING_POS.x;
    const rz = z - CLEARING_POS.z;
    if (rz < -1 && rz > -42) {
      const axisDist = Math.abs(rx - -rz * 0.24);
      if (axisDist < 8.2) return true;
    }
    // Wide-camera sightline & mountain vista corridor along river valley
    if (z > 14 && z < 36 && Math.abs(x - (riverCenter(z) + 2.8)) < 5.8) return true;
    if (z > 0 && z < 20 && x > 2.0 && x < 9.5) return true;
    // Open upstream river vista corridor so distant snow-capped mountain peaks tower into view!
    if (z < -42 && Math.abs(x - riverCenter(z)) < riverHalfWidth(z) + 8.5) return true;
    return false;
  }

  function addInst(bucket, x, z, scale, rotY) {
    const y = groundHeight(x, z) - 0.35; // firmly rooted into snow/slope, zero floating!
    bucket.push({ x, y, z, scale, rotY });
  }

  // 1. Hand-composed hero trees framing `wide`, `down`, and `lying`:
  const composedHero = [
    // Cathedral perimeter framing `lying` (wide open sky & golden sun right of center!)
    { x: CLEARING_POS.x + 10.4, z: CLEARING_POS.z - 8.6, s: 1.32, b: 0 },
    { x: CLEARING_POS.x + 9.4, z: CLEARING_POS.z + 5.8, s: 1.12, b: 1 },
    { x: CLEARING_POS.x + 15.8, z: CLEARING_POS.z - 12.8, s: 1.28, b: 0 }, // far right cathedral spire
    { x: CLEARING_POS.x + 11.2, z: CLEARING_POS.z + 0.4, s: 1.18, b: 1 },

    // Left-bank foreground & midground hero spruces framing `wide` AND left side of `lying`!
    { x: riverCenter(-11.65) - riverHalfWidth(-11.65) - 2.8, z: -11.65, s: 2.08, b: 1 },
    { x: riverCenter(8) - riverHalfWidth(8) - 3.0, z: 8.0, s: 1.06, b: 0 },
    { x: riverCenter(0) - riverHalfWidth(0) - 3.6, z: 0.0, s: 1.24, b: 1 },
    { x: riverCenter(-7) - riverHalfWidth(-7) - 2.6, z: -7.0, s: 1.77, b: 0 },
    { x: riverCenter(-18) - riverHalfWidth(-18) - 3.4, z: -18.0, s: 1.47, b: 1 },
    { x: riverCenter(-28) - riverHalfWidth(-28) - 3.8, z: -28.0, s: 1.16, b: 0 },

    // Right-bank foreground & upstream hero spruces framing `wide`
    { x: riverCenter(-9) + riverHalfWidth(-9) + 5.7, z: -9.0, s: 0.88, b: 0 },
    { x: riverCenter(-22) + riverHalfWidth(-22) + 8.8, z: -22.0, s: 0.84, b: 1 },
    { x: riverCenter(-34) + riverHalfWidth(-34) + 5.2, z: -34.0, s: 1.20, b: 0 },
    { x: riverCenter(-46) + riverHalfWidth(-46) + 5.4, z: -46.0, s: 1.18, b: 1 },
  ];

  for (const t of composedHero) {
    addInst(t.b === 0 ? heroA : heroB, t.x, t.z, t.s * (0.93 + 0.16 * Math.cos(t.x + t.z)), rng() * Math.PI * 2);
  }

  // 2. Midground TreeGen White Spruces lining river bends & lower valley slopes
  const placedMid = [...heroA, ...heroB];
  for (let attempt = 0; attempt < 900 && mid.length < 66; attempt += 1) {
    const z = -118 + rng() * 150;
    const side = rng() < 0.5 ? -1 : 1;
    const hw = riverHalfWidth(z);
    const bankOff = 3.2 + Math.pow(rng(), 1.22) * 44.0;
    const x = riverCenter(z) + side * (hw + bankOff);
    if (Math.abs(x) > 95) continue;
    if (isBlocked(x, z, 2.6)) continue;

    let tooClose = false;
    for (const prev of placedMid) {
      if ((prev.x - x) ** 2 + (prev.z - z) ** 2 < 22.0) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const scale = 0.80 + rng() * 0.62;
    const entry = { x, y: groundHeight(x, z) - 0.38, z, scale, rotY: rng() * Math.PI * 2 };
    mid.push(entry);
    placedMid.push(entry);
  }

  // Fill the lower flanks behind the clearing, keeping the gap towards the sun.
  for (const [x,z,scale] of [
    [19,-18,1.11], [18,-25,0.78], [25,-24,1.26], [23,-31,1.0],
    [15,-13,0.56], [23,-5,1.2], [28,-17,1.05], [25,-36,1.23],
    [-13,-23,1.4], [-11,-31,1.12], [-9,-39,0.98], [-22,-11,1.56],
  ]) addInst(mid, x, z, scale, rng() * Math.PI * 2);

  // 3. Far crossed-card spruce impostors carpeting upper slopes & deep valley pass (super cheap!)
  for (let attempt = 0; attempt < 1600 && far.length < 320; attempt += 1) {
    const z = -196 + rng() * 215;
    const side = rng() < 0.5 ? -1 : 1;
    const hw = riverHalfWidth(z);
    const inDeepValley = z < -112;
    const minOff = inDeepValley ? 11.0 : 38.0;
    const maxOff = inDeepValley ? 94.0 : 96.0;
    const bankOff = minOff + rng() * (maxOff - minOff);
    const x = riverCenter(z) + side * (hw + bankOff);
    if (Math.abs(x) > 112) continue;
    if (bankDistance(x, z) < 3.0) continue;
    // Don't stick isolated impostor tops right above the hero right-bank treeline in `wide`
    if (side > 0 && z > -70 && z < 10 && bankOff < 54) continue;

    const scale = 0.50 + rng() * 0.59;
    addInst(far, x, z, scale, rng() * Math.PI);
  }

  // Small spruce colonise the edges of sunlit gaps in loose groups.
  for (const [x,z,scale] of [
    [-14.7,3.1,0.217], [-15.35,3.53,0.108], [-14.94,3.72,0.092],
    [-16.2,-5.4,0.26], [-16.9,-4.3,0.125], [-14.4,-7.86,0.153],
    [13.3,4.56,0.174], [13.8,5.33,0.105], [12.46,5.6,0.092],
    [11.3,-7.8,0.121], [10.68,-8.6,0.156], [8.7,-10.61,0.116],
    [8.6,-21.9,0.259], [9.6,-22.6,0.127], [-10.7,-25.3,0.16],
  ]) addInst(mid,x,z,scale,rng()*Math.PI*2);
  return { heroA, heroB, mid, far };
}
