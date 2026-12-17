/**
 * Shared deterministic geography for Play Dead (`--scene valley`).
 *
 * Pure JS (no DOM/WebGL) so terrain heights, river channel curves, boulder
 * positions, and clearing coordinates can be unit-tested and shared cleanly
 * across terrain, water, trees, props, mist, and camera views.
 *
 * Units: metres. +Y is up. River flows roughly from -Z (mountains) toward +Z.
 * Water surface rests at y = 0.0 for razor-sharp planar mirror reflections.
 */

export const VALLEY_BOUNDS = {
  zMin: -215,
  zMax: 65,
  xHalf: 118,
};

// Exact sun direction from src/scene/bear-close-scene.mjs (kept identical).
export const VALLEY_SUN_DIR = (() => {
  const x = 0.310;
  const y = 0.48;
  const z = -0.82;
  const len = Math.hypot(x, y, z);
  return [x / len, y / len, z / len];
})();

// Clearing on the right snowy bank where the player lies (~2.9 m from the icy bank).
export const CLEARING_POS = { x: 6.35, z: 0.2 };

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function makeRng(seed) {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let v = Math.imul(s ^ (s >>> 15), 1 | s);
    v ^= v + Math.imul(v ^ (v >>> 7), 61 | v);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

// Fast periodic value noise table (deterministic, zero allocations at query time)
const NOISE_N = 256;
const NOISE_MASK = NOISE_N - 1;
const NOISE_TABLE = (() => {
  const rng = makeRng(42197);
  const arr = new Float32Array(NOISE_N * NOISE_N);
  for (let i = 0; i < arr.length; i += 1) {
    arr[i] = rng() * 2 - 1;
  }
  return arr;
})();

export function noise2D(x, z) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  let fx = x - ix;
  let fz = z - iz;
  fx = fx * fx * (3 - 2 * fx);
  fz = fz * fz * (3 - 2 * fz);
  const x0 = ix & NOISE_MASK;
  const x1 = (ix + 1) & NOISE_MASK;
  const z0 = (iz & NOISE_MASK) * NOISE_N;
  const z1 = ((iz + 1) & NOISE_MASK) * NOISE_N;
  const a = NOISE_TABLE[z0 + x0] * (1 - fx) + NOISE_TABLE[z0 + x1] * fx;
  const b = NOISE_TABLE[z1 + x0] * (1 - fx) + NOISE_TABLE[z1 + x1] * fx;
  return a * (1 - fz) + b * fz;
}

export function fbm2D(x, z, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i += 1) {
    sum += amp * noise2D(x * freq + i * 17.3, z * freq - i * 11.7);
    freq *= 2.04;
    amp *= 0.5;
  }
  return sum;
}

/**
 * S-curve mountain river centerline x(z).
 * Passes just left of the snowy clearing at z = 0, bends right around z = -48,
 * then sweeps back left around z = -105 toward the mountain valley pass.
 */
export function riverCenter(z) {
  return (
    -4.6 +
    6.1 * Math.sin(z * 0.036 + 2.75) +
    2.25 * Math.sin(z * 0.072 - 0.55) -
    0.011 * z
  );
}

export function riverCenterSlope(z) {
  return (riverCenter(z + 0.25) - riverCenter(z - 0.25)) / 0.5;
}

/**
 * River half-width in metres at longitudinal coordinate z.
 */
export function riverHalfWidth(z) {
  return (
    5.65 +
    1.35 * Math.sin(z * 0.052 + 0.55) +
    0.72 * Math.cos(z * 0.105 - 0.35) +
    0.55 * noise2D(z * 0.09, 3.7) +
    2.6 * smoothstep(-95, -185, z)
  );
}

/**
 * Water surface level (flat 0.0 m glacial valley reach for exact planar reflections).
 */
export function riverLevel() {
  return 0.0;
}

/**
 * Signed distance from river edge: negative inside water, positive on land.
 */
export function bankDistance(x, z) {
  const dx = x - riverCenter(z);
  return Math.abs(dx) - riverHalfWidth(z) - shoreOffset(z, Math.sign(dx));
}

// Scour and shelves vary independently on the two banks, within the apron
// of the water mesh. Keep the nominal channel and its wake coordinates.
export function shoreOffset(z, side) {
  return 0.57 * noise2D(z * 0.31, side * 3.72)
    + 0.283 * noise2D(z * 0.83 + 6.31, side * 5.24)
    + 0.136 * noise2D(z * 2.2, side * 1.33);
}

/**
 * Continuous terrain height y(x, z) in metres.
 * Includes carved pebble riverbed, sculpted snow banks, soft wind drifts,
 * gentle clearing terrace + subtle body hollow, and rising alpine valley walls.
 */
export function groundHeight(x, z) {
  const cx = riverCenter(z);
  const hw = riverHalfWidth(z);
  const dx = x - cx;
  const edge = Math.abs(dx) - hw - shoreOffset(z, Math.sign(dx));

  const macro = noise2D(x * 0.032, z * 0.032);
  const mid = noise2D(x * 0.115 + 4.1, z * 0.115 - 2.3);
  const fine = noise2D(x * 0.38 - 9.2, z * 0.38 + 6.4);

  // Smooth clearing flatten factor around where the player lies
  const cdx = x - CLEARING_POS.x;
  const cdz = z - CLEARING_POS.z;
  const cDist = Math.hypot(cdx, cdz);
  const clearingFlat = 1 - smoothstep(2.6, 8.8, cDist);

  // Subtle supine body hollow right at CLEARING_POS (oriented slightly toward the river/sun)
  const bodyAngle = -0.35;
  const bx = cdx * Math.cos(bodyAngle) - cdz * Math.sin(bodyAngle);
  const bz = cdx * Math.sin(bodyAngle) + cdz * Math.cos(bodyAngle);
  const bodyHollow = -0.075 * Math.exp(-(bx * bx) / 0.24 - (bz * bz) / 1.15);

  if (edge < 0) {
    // Riverbed: deeper thalweg swinging toward outer bends, shallow pebble bars near shore
    const u = dx / Math.max(1, hw);
    const thalweg = 0.32 * Math.sin(z * 0.048 + 1.2);
    const tShift = (u - thalweg) * 1.65;
    const centerDepth = 1.18 + 0.62 * Math.exp(-(tShift * tShift));
    const shoreTaper = 1 - Math.exp(edge * 0.58);
    const cobble = 0.14 * mid + 0.06 * fine;
    return -Math.max(0.03, (centerDepth + cobble) * shoreTaper);
  }

  // Snow bank rise + wind-sculpted drifts
  const shelf = noise2D(z * 0.6, Math.sign(dx) * 2.45);
  const bankLip = 0.28 * smoothstep(-0.08, 0.66 + shelf * 0.34, edge)
    + (0.44 + 0.13 * fine) * smoothstep(0.08, 1.86 + 0.48 * mid, edge);
  const terraceSlope = 0.042 * edge * (1 - 0.55 * clearingFlat);
  const drift = 0.41 * mid + 0.22 * fine
    + 0.27 * Math.sin(x * 0.41 + z * 0.28 + macro * 2.2)
    + 0.115 * noise2D(x * 0.65 - z * 0.32, z * 0.38 + 1.1)
    + 0.043 * noise2D(x * 1.7 + z * 0.83, z * 0.77);
  const driftRoll = drift * smoothstep(0.08, 2.13, edge) * (1 - 0.53 * clearingFlat)
    + 0.16 * Math.exp(-((edge - 0.65) ** 2) * 3.3) * (1 + shelf);

  // Valley foothills rising steeply past the riverside snow meadows
  const wallStart = dx > 0 ? 11.5 : 8.5;
  const wallEdge = Math.max(0, edge - wallStart);
  const valleyWall =
    Math.pow(wallEdge, 1.34) * (0.145 + 0.065 * Math.max(-0.4, macro)) +
    smoothstep(10, 52, wallEdge) * (4.2 * macro + 1.4 * mid);

  // Subtle amphitheatre lift far upstream to frame the mountain valley pass
  const farValley = smoothstep(-135, -210, z) * Math.max(0, edge - 4) * 0.18;

  const surface = bankLip + terraceSlope + driftRoll + valleyWall + farValley + bodyHollow;
  // A wind-packed trail beside the water. Keep the drift shoulders, but
  // grade the walking surface gently enough for a four-footed visitor.
  const trail = (1 - smoothstep(0.65, 1.65, Math.abs(cdx))) *
    smoothstep(-12, -10.6, cdz) * (1 - smoothstep(0.85, 2.2, cdz));
  const packed = 0.714 + 0.034 * Math.sin(cdz * 0.85) + 0.018 * fine +
    0.009 * noise2D(2.4 * x, 1.7 * z) + bodyHollow * 0.17;
  return surface + trail * (packed - surface);
}

export function waterDepth(x, z) {
  return Math.max(0, riverLevel() - groundHeight(x, z));
}

/**
 * Deterministic river boulders, bank outcrops, and vulture perch rock.
 */
export function generateValleyRocks() {
  const rng = makeRng(84211);
  const rocks = [];

  function addRock(x, z, rx, ry, rz, rotY, opts = {}) {
    const gy = groundHeight(x, z);
    const inRiver = opts.inRiver ?? bankDistance(x, z) < 0.35;
    // Embed cleanly into riverbed or snowbank so zero boulders float
    const inClearing = Math.hypot(x - CLEARING_POS.x, z - CLEARING_POS.z) < 5.5;
    const baseY = inRiver ? Math.min(gy, -0.35) : gy - ry * (inClearing && z < -2.5 ? 1.10 : 0.49);
    const y = opts.topY !== undefined ? opts.topY - ry : baseY + ry * (opts.lift ?? 0.62);
    rocks.push({
      x,
      y,
      z,
      rx,
      ry,
      rz,
      rotY,
      rotX: (rng() - 0.5) * 0.22,
      rotZ: (rng() - 0.5) * 0.22,
      variant: Math.floor(rng() * 3),
      inRiver,
      isPerch: Boolean(opts.isPerch),
    });
  }

  // Hero flat-topped riverside perch boulder (ideal vulture rock near the clearing bank!)
  const perchZ = -3.8;
  const perchX = riverCenter(perchZ) + riverHalfWidth(perchZ) - 0.35;
  addRock(perchX, perchZ, 1.38, 0.96, 1.18, 0.42, {
    inRiver: true,
    isPerch: true,
    topY: 1.08,
  });
  // Companion river stones beside the perch
  addRock(perchX - 1.55, perchZ + 0.9, 0.72, 0.54, 0.64, 1.3, { inRiver: true, topY: 0.42 });
  addRock(perchX - 0.95, perchZ - 1.35, 0.56, 0.42, 0.52, 2.2, { inRiver: true, topY: 0.28 });

  // Composed river boulders breaking the current along the S-curve (generating crisp wakes!)
  const heroRiverSpecs = [
    // [u across river (-0.85..0.85), z, rx, ry, rz, topAboveWater]
    [-0.58, 13.5, 1.25, 0.88, 1.12, 0.56],
    [-0.36, 12.2, 0.62, 0.48, 0.58, 0.26],
    [0.62, 8.8, 1.08, 0.78, 0.95, 0.48],
    [-0.22, 3.4, 0.82, 0.62, 0.94, 0.34],
    [-0.68, -2.2, 1.48, 1.05, 1.32, 0.72],
    [-0.45, -1.1, 0.68, 0.48, 0.65, 0.25],
    [0.28, -11.4, 0.95, 0.68, 1.04, 0.42],
    [-0.52, -16.8, 1.35, 0.95, 1.24, 0.64],
    [0.54, -22.5, 1.52, 1.12, 1.36, 0.82],
    [0.34, -21.2, 0.76, 0.55, 0.72, 0.30],
    [-0.18, -29.0, 0.92, 0.66, 0.86, 0.36],
    [-0.64, -36.5, 1.65, 1.18, 1.42, 0.85],
    [0.48, -44.0, 1.28, 0.92, 1.18, 0.58],
    [-0.35, -54.0, 1.15, 0.84, 1.06, 0.52],
    [0.64, -66.0, 1.72, 1.24, 1.55, 0.92],
    [-0.48, -82.0, 1.58, 1.15, 1.45, 0.80],
    [0.25, -98.0, 1.35, 0.96, 1.22, 0.64],
    [-0.62, -122.0, 1.85, 1.35, 1.62, 0.96],
  ];
  for (const [u, z, rx, ry, rz, topY] of heroRiverSpecs) {
    const x = riverCenter(z) + u * riverHalfWidth(z);
    addRock(x, z, rx, ry, rz, rng() * Math.PI * 2, { inRiver: true, topY });
  }

  // Bank boulders & snow-capped rocky outcrops along both shorelines
  for (const side of [-1, 1]) {
    for (let i = 0; i < 36; i += 1) {
      const z = -158 + rng() * 195;
      // Keep the body clearing itself open and natural
      if (side === 1 && z > -2.5 && z < 4.5) continue;
      const hw = riverHalfWidth(z);
      const offset = hw + (0.1 + rng() * 3.8);
      const x = riverCenter(z) + side * offset;
      const s = 0.45 + Math.pow(rng(), 1.5) * 1.45;
      addRock(x, z, s * (0.9 + rng() * 0.4), s * (0.55 + rng() * 0.38), s * (0.85 + rng() * 0.35), rng() * Math.PI * 2, {
        inRiver: offset < hw + 0.55,
      });
      if (rng() > 0.52) {
        const cs = s * (0.35 + rng() * 0.35);
        addRock(
          x + (rng() - 0.5) * s * 1.8,
          z + (rng() - 0.5) * s * 1.8,
          cs * 1.1,
          cs * 0.68,
          cs * 0.95,
          rng() * Math.PI * 2,
        );
      }
    }
  }

  // Two subtle low snow-capped rocks framing the edges of the clearing (visible in `down`)
  addRock(CLEARING_POS.x + 2.55, CLEARING_POS.z - 1.65, 0.68, 0.42, 0.58, 0.7, { lift: 0.48 });
  addRock(CLEARING_POS.x - 1.75, CLEARING_POS.z + 2.1, 0.52, 0.34, 0.48, 2.1, { lift: 0.45 });

  // Leave the crown of the landing boulder clear of random bank stones.
  return rocks.filter(r => r.isPerch || (Math.hypot(r.x - perchX, r.z - perchZ) > 1.24 &&
    !(r.z > -11 && r.z < -2 && Math.abs(r.x - CLEARING_POS.x) < r.rx + 1)));
}

/**
 * Generate the deterministic bear & fox paw-print trails across the snow clearing.
 * Each print: { x, z, yaw, length, width, depth, kind: 'bear' | 'fox', isLeft }
 */
export function generateAnimalTracks() {
  const prints = [];
  const rng = makeRng(419);

  // 1. Bear track trail: natural alternating heavy paw prints curving from the right-bank
  //    treeline across the snow clearing where the player lies toward the riverbank.
  const bearPoints = [
    [10.2, -4.4],
    [9.1, -3.1],
    [7.86, -2.01],
    [7.1, -0.9],
    [6.35, 0.0],
    [5.65, 0.95],
    [5.05, 1.95],
    [5.7, 3.18],
  ];

  for (let i = 0; i < bearPoints.length - 1; i += 1) {
    const [x0, z0] = bearPoints[i];
    const [x1, z1] = bearPoints[i + 1];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const dist = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    const steps = Math.max(1, Math.round(dist / 0.72));
    for (let s = 0; s < steps; s += 1) {
      const t = s / steps;
      const idx = prints.length;
      const side = idx % 2 === 0 ? -1 : 1;
      const px = -dz / dist;
      const pz = dx / dist;
      const straddle = side * (0.16 + 0.071*rng());
      const x = x0 + dx * t + px * straddle;
      const z = z0 + dz * t + pz * straddle;
      if (bankDistance(x, z) < 0.85) continue;
      prints.push({
        x,
        z,
        yaw: yaw + side * 0.11 + (rng()-0.5)*0.22,
        length: 0.23 + rng()*0.062,
        width: 0.172 + rng()*0.023,
        depth: 0.055,
        kind: 'bear',
        isLeft: side < 0,
      });
    }
  }

  // 2. Delicate fox/hare tracks curving gently along the upper bank drift
  let foxStep = 0;
  const foxPoints = [
    [4.82, -5.8],
    [5.18, -3.9],
    [5.01, -2.0],
    [4.95, -0.3],
    [5.1, 1.3],
    [5.45, 2.9],
  ];
  for (let i = 0; i < foxPoints.length - 1; i += 1) {
    const [x0, z0] = foxPoints[i];
    const [x1, z1] = foxPoints[i + 1];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const dist = Math.hypot(dx, dz);
    const yaw = Math.atan2(dx, dz);
    const steps = Math.max(2, Math.round(dist / 0.52));
    for (let s = 0; s < steps; s += 1) {
      const t = s / steps;
      const side = foxStep++ % 2 === 0 ? -1 : 1;
      const px = -dz / dist;
      const pz = dx / dist;
      const x = x0 + dx * t + px * side * 0.055;
      const z = z0 + dz * t + pz * side * 0.055;
      if (bankDistance(x, z) < 0.85) continue;
      prints.push({
        x,
        z,
        yaw,
        length: 0.10,
        width: 0.075,
        depth: 0.028,
        kind: 'fox',
        isLeft: side < 0,
      });
    }
  }

  return prints;
}
