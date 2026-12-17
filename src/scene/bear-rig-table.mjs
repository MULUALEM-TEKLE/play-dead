/**
 * Single rig, clip, and control table for all bear models in Play Dead.
 *
 * Keeps every joint name, coat mesh name, fur-mask channel, bone range,
 * clip alias, and control binding in ONE file so scene & fur code never
 * depend on a single GLB layout.
 *
 * Profiles:
 *   1. `own-brown-game`  — production brown bear (`game/bear.glb` + `bear.md`):
 *      +Z forward, HeadCoat + BodyCoat with `COLOR_0.w` fur-length mask,
 *      real Eyes/Corneas/Lids/Lips/Tongue/Teeth, 44 named bones (identity bind).
 *   2. `meshy-brown-raw` — temporary 31-joint Meshy brown bear
 *      (`rig-rigged_character_glb_url.glb`): `joint_01..joint_31`, angled body,
 *      painted eyes, no clips.
 */

export const BEAR_RIG_TABLE = Object.freeze({
  'own-brown-game': Object.freeze({
    id: 'own-brown-game',
    label: 'Own brown bear (game rig)',
    detectBones: ['Head', 'Neck', 'Poll', 'Jaw', 'LidTop_L', 'Nostril_L'],
    bodyForward: [0, 0, 1],
    paws: ['ForePaw_L', 'ForePaw_R', 'HindPaw_L', 'HindPaw_R'],
    faceForward: [0, 0, 1],
    rootYawFixRad: 0.0,
    // With `lean-in` held at its end (2.6 s), the bear naturally leans down on all fours (y=0)
    // with its nose at (0.014, 0.300, 1.000) m — zero artificial root pitch needed!
    leanPitchRad: 0.0,
    rootOffset: [0.0, 0.0, 0.0],
    // Bones that receive additive `sniff` movement on top of the held end of `lean-in`
    sniffOverlayBones: [
      'Head', 'Poll', 'Ear_L', 'Ear_R', 'Brow_L', 'Brow_R', 'Nostril_L', 'Nostril_R',
    ],
    coatStyle: 'brown',
    coatMeshes: Object.freeze([
      { name: 'HeadCoat', zMinFilter: null, maxLengthM: 0.052 },
      { name: 'BodyCoat', zMinFilter: null, maxLengthM: 0.058 },
    ]),
    // Non-coat sub-meshes (never grow fur on these)
    eyeMeshNames: ['Eyes'],
    corneaMeshNames: ['Corneas'],
    lidMeshNames: ['Lids'],
    hideSubMaterials: ['Catchlight'], // use live optical winter-sky cornea reflections instead of static dot
    joints: Object.freeze({
      root: ['Rump'],
      pelvis: ['Pelvis'],
      spine: ['SpineRear', 'SpineMid', 'SpineFront', 'Withers'],
      belly: ['Belly'],
      chest: ['Withers', 'SpineFront'],
      neck: ['Neck', 'Poll'],
      head: ['Head'],
      snout: [],
      jaw: ['Jaw'],
      nose: [],
      nostrilLeft: ['Nostril_L'],
      nostrilRight: ['Nostril_R'],
      eyeLeft: ['Eye_L'],
      eyeRight: ['Eye_R'],
      browLeft: ['Brow_L'],
      browRight: ['Brow_R'],
      lidLeftUpper: ['LidTop_L'],
      lidLeftLower: ['LidBottom_L'],
      lidRightUpper: ['LidTop_R'],
      lidRightLower: ['LidBottom_R'],
      earLeft: ['Ear_L'],
      earRight: ['Ear_R'],
      headFurZones: ['Head', 'Poll', 'Neck', 'Jaw', 'Ear_L', 'Ear_R', 'Brow_L', 'Brow_R'],
      collarFurZones: ['Withers', 'SpineFront', 'Shoulder_L', 'Shoulder_R', 'Scapula_R'],
      neckLongZones: ['Neck', 'Poll', 'Withers', 'SpineFront', 'Shoulder_L', 'Shoulder_R'],
      bareNoFurZones: [
        'Eye_L', 'Eye_R', 'LidTop_L', 'LidBottom_L', 'LidTop_R', 'LidBottom_R',
        'Nostril_L', 'Nostril_R',
      ],
    }),
    clips: Object.freeze({
      breathe: ['breathe', 'idle', 'Idle', 'idle_breathing'],
      sniff: ['sniff', 'sniffing', 'Sniff', 'Sniffing'],
      leanIn: ['lean-in', 'lean_in'],
      earToChest: ['ear-to-chest', 'ear_to_chest'],
      look: ['look', 'Look'],
      offended: ['offended', 'Offended'],
      walk: ['walk', 'Walk'],
      leave: ['leave', 'Leave'],
      attack: ['attack'],
      idle: ['breathe', 'idle', 'Idle'],
      blink: ['blink', 'Blink'],
      walkSpeedMps: 0.66,
    }),
    // Exact local axes & documented safe ranges from bear.md (bind rotations are identity)
    controls: Object.freeze({
      headTiltAxis: [0, 0, 1], // Z ±30°
      headPitchAxis: [1, 0, 0], // X: Head ±18°, Neck/Poll ±35°
      headYawAxis: [0, 1, 0], // Y: Head ±22°, Neck/Poll ±20°
      neckShare: 0.32,
      pollShare: 0.34,
      headShare: 0.34,
      jawOpenAxis: [1, 0, 0], // X 0 to 25°
      jawClosedDeg: 0.0,
      lidCloseAxis: [1, 0, 0],
      lidTopMaxDeg: 31.0, // LidTop_* X 0 to +31° sweeps upper lid down
      lidBottomMaxDeg: -17.0, // LidBottom_* X 0 to -17° lifts lower lid up
      eyeYawMaxDeg: 15.0,
      eyePitchMaxDeg: 10.0,
      earYawAxis: [0, 1, 0], // Y ±24°
      earFoldAxis: [0, 0, 1], // Z ±14°
      browLiftMinM: -0.004,
      browLiftMaxM: 0.007,
      nostrilFlareLeftX: 0.005, // L: 0 to +0.005 m
      nostrilFlareRightX: -0.005, // R: 0 to -0.005 m
      bellyBreathMaxM: 0.014,
      morphBlink: ['blink', 'Blink'],
      morphBlinkLeft: ['blink_L', 'blinkL'],
      morphBlinkRight: ['blink_R', 'blinkR'],
      morphSniff: ['sniff', 'Sniff'],
      morphJaw: ['jaw_open', 'jawOpen'],
    }),
    furMask: Object.freeze({
      // Per bear.md: geometry.attributes.color.getW(i) is fur length 0..1 on BodyCoat & HeadCoat
      vertexColorChannel: 'w',
      customAttribute: null,
      maxFurLengthM: 0.052,
      keepBaseMaterialOpaque: true,
    }),
    // Nose leather zone fallback anchor (strictly gated by authored color.w < 0.05!)
    landmarks: Object.freeze({
      noseCenter: [0.014, 0.738, 0.662],
      noseHalfSize: [0.052, 0.040, 0.036],
      noseZMin: 0.630,
      noseYMin: 0.696,
      eyeRadius: 0.0155,
      earRadius: 0.072,
    }),
  }),

  'meshy-brown-raw': Object.freeze({
    id: 'meshy-brown-raw',
    label: 'Own brown bear (raw 31-joint rig)',
    detectBones: ['joint_26', 'joint_25', 'joint_27'],
    bodyForward: [0.28, 0, 0.96],
    faceForward: [0.035, 0, 0.999],
    rootYawFixRad: 0.0,
    leanPitchRad: 0.22,
    rootOffset: [-0.26, 0.0, -0.45],
    coatStyle: 'brown',
    coatMeshes: Object.freeze([
      { name: null, zMinFilter: null, maxLengthM: 0.044 },
    ]),
    eyeMeshNames: [],
    corneaMeshNames: [],
    lidMeshNames: [],
    hideSubMaterials: [],
    joints: Object.freeze({
      root: ['joint_01'],
      pelvis: [],
      spine: ['joint_02', 'joint_05', 'joint_04', 'joint_03'],
      belly: [],
      chest: ['joint_17', 'joint_03'],
      neck: ['joint_27'],
      head: ['joint_26'],
      snout: ['joint_25'],
      jaw: [],
      nose: [],
      nostrilLeft: [],
      nostrilRight: [],
      eyeLeft: [],
      eyeRight: [],
      browLeft: [],
      browRight: [],
      lidLeftUpper: [],
      lidLeftLower: [],
      lidRightUpper: [],
      lidRightLower: [],
      earLeft: [],
      earRight: [],
      headFurZones: ['joint_25', 'joint_26', 'joint_27'],
      collarFurZones: ['joint_17', 'joint_03', 'joint_22', 'joint_31'],
      neckLongZones: ['joint_27', 'joint_17', 'joint_03', 'joint_22', 'joint_31'],
      bareNoFurZones: [],
    }),
    clips: Object.freeze({
      sniff: ['sniff', 'sniffing'],
      idle: ['idle', 'idle_breathing'],
      blink: ['blink'],
    }),
    controls: Object.freeze({
      headTiltAxis: [0, 0, 1],
      headPitchAxis: [1, 0, 0],
      headYawAxis: [0, 1, 0],
      neckShare: 0.42,
      pollShare: 0.0,
      headShare: 0.58,
      jawOpenAxis: [1, 0, 0],
      jawClosedDeg: 0.0,
      lidCloseAxis: [1, 0, 0],
      lidTopMaxDeg: 0,
      lidBottomMaxDeg: 0,
      eyeYawMaxDeg: 0,
      eyePitchMaxDeg: 0,
      earYawAxis: [0, 1, 0],
      earFoldAxis: [0, 0, 1],
      browLiftMinM: 0,
      browLiftMaxM: 0,
      nostrilFlareLeftX: 0,
      nostrilFlareRightX: 0,
      bellyBreathMaxM: 0,
      morphBlink: [],
      morphBlinkLeft: [],
      morphBlinkRight: [],
      morphSniff: [],
      morphJaw: [],
    }),
    furMask: Object.freeze({
      vertexColorChannel: null,
      customAttribute: null,
      maxFurLengthM: 0.044,
      keepBaseMaterialOpaque: false,
    }),
    landmarks: Object.freeze({
      eyeLeft: [0.333, 0.931, 0.806],
      eyeRight: [0.193, 0.931, 0.814],
      eyeRadius: 0.0145,
      noseCenter: [0.267, 0.819, 0.945],
      noseHalfSize: [0.050, 0.034, 0.028],
      nostrilLeft: [0.289, 0.824, 0.947],
      nostrilRight: [0.247, 0.822, 0.949],
      earLeft: [0.420, 1.115, 0.650],
      earRight: [0.106, 1.120, 0.678],
      earRadius: 0.078,
      mouth: Object.freeze({
        centerX: 0.266,
        yBase: 0.764,
        zRef: 0.90,
        slopeYPerZ: -0.09,
        zMin: 0.810,
        zMax: 0.955,
        halfWidth: 0.075,
        bandHalfY: 0.020,
      }),
      furRearCutoffForward: -0.28,
    }),
  }),
});

export function resolveBone(boneMap, candidates = []) {
  for (const name of candidates) {
    if (boneMap.has(name)) return boneMap.get(name);
  }
  const lowerMap = new Map();
  for (const [k, v] of boneMap.entries()) lowerMap.set(k.toLowerCase(), v);
  for (const name of candidates) {
    const hit = lowerMap.get(name.toLowerCase());
    if (hit) return hit;
  }
  return null;
}

export function resolveBones(boneMap, candidates = []) {
  const out = [];
  const seen = new Set();
  const lowerMap = new Map();
  for (const [k, v] of boneMap.entries()) lowerMap.set(k.toLowerCase(), v);
  for (const name of candidates) {
    const hit = boneMap.get(name) || lowerMap.get(name.toLowerCase());
    if (hit && !seen.has(hit)) {
      seen.add(hit);
      out.push(hit);
    }
  }
  return out;
}

export function resolveClip(animations, profile, logicalName) {
  if (!Array.isArray(animations) || animations.length === 0) return null;
  const aliases = profile.clips?.[logicalName] || [];
  for (const alias of aliases) {
    const exact = animations.find((c) => c.name === alias);
    if (exact) return exact;
  }
  for (const alias of aliases) {
    const lower = alias.toLowerCase();
    const fuzzy = animations.find((c) => c.name.toLowerCase().includes(lower));
    if (fuzzy) return fuzzy;
  }
  return null;
}

export function resolveMorphControls(rootScene, profile) {
  const controls = { blink: [], blinkLeft: [], blinkRight: [], sniff: [], jaw: [] };
  const matchNames = (dict, aliases) => {
    if (!dict || !aliases?.length) return [];
    const hits = [];
    const keys = Object.keys(dict);
    for (const alias of aliases) {
      const lower = alias.toLowerCase();
      for (const k of keys) {
        if (k.toLowerCase() === lower || k.toLowerCase().includes(lower)) {
          if (!hits.includes(dict[k])) hits.push(dict[k]);
        }
      }
    }
    return hits;
  };
  rootScene.traverse((o) => {
    if (!o.isMesh || !o.morphTargetDictionary || !o.morphTargetInfluences) return;
    const dict = o.morphTargetDictionary;
    for (const [slot, aliasKey] of [
      ['blink', 'morphBlink'],
      ['blinkLeft', 'morphBlinkLeft'],
      ['blinkRight', 'morphBlinkRight'],
      ['sniff', 'morphSniff'],
      ['jaw', 'morphJaw'],
    ]) {
      for (const index of matchNames(dict, profile.controls?.[aliasKey])) {
        controls[slot].push({ mesh: o, index });
      }
    }
  });
  return controls;
}

/**
 * Inspect loaded glTF scene + bones + meshes + clips and return the resolved
 * rig profile and live bindings from BEAR_RIG_TABLE.
 */
export function resolveBearRig(gltf) {
  const boneMap = new Map();
  const skinnedMeshes = [];
  const allMeshes = [];

  gltf.scene.traverse((o) => {
    if (o.isBone) boneMap.set(o.name, o);
    if (o.isSkinnedMesh) skinnedMeshes.push(o);
    if (o.isMesh) allMeshes.push(o);
  });

  const isGameBear = BEAR_RIG_TABLE['own-brown-game'].detectBones.every((b) => boneMap.has(b));
  const profile = isGameBear ? BEAR_RIG_TABLE['own-brown-game'] : BEAR_RIG_TABLE['meshy-brown-raw'];

  const matchesNodeOrParent = (mesh, names) => {
    if (!names?.length) return false;
    const set = new Set(names.map((n) => n.toLowerCase()));
    return (
      set.has((mesh.name || '').toLowerCase()) ||
      set.has((mesh.parent?.name || '').toLowerCase())
    );
  };

  const eyeMeshes = allMeshes.filter((m) => matchesNodeOrParent(m, profile.eyeMeshNames));
  const corneaMeshes = allMeshes.filter((m) => matchesNodeOrParent(m, profile.corneaMeshNames));
  const lidMeshes = allMeshes.filter((m) => matchesNodeOrParent(m, profile.lidMeshNames));

  // Resolve coat meshes (e.g. HeadCoat + BodyCoat on game bear, or single main mesh on raw Meshy)
  const coatEntries = [];
  for (const spec of profile.coatMeshes) {
    if (spec.name) {
      const mesh = skinnedMeshes.find(
        (m) => m.name === spec.name || m.parent?.name === spec.name,
      );
      if (mesh) coatEntries.push({ mesh, spec });
    } else {
      // Single-mesh fallback: largest skinned mesh
      let best = null;
      let bestCnt = -1;
      for (const m of skinnedMeshes) {
        const cnt = m.geometry?.attributes?.position?.count || 0;
        if (cnt > bestCnt) {
          bestCnt = cnt;
          best = m;
        }
      }
      if (best) coatEntries.push({ mesh: best, spec });
    }
  }

  const headCoatMesh = coatEntries[0]?.mesh || skinnedMeshes[0] || null;
  const j = profile.joints;
  const bound = {
    root: resolveBone(boneMap, j.root),
    pelvis: resolveBone(boneMap, j.pelvis),
    spine: resolveBones(boneMap, j.spine),
    belly: resolveBone(boneMap, j.belly),
    chest: resolveBone(boneMap, j.chest),
    neck: resolveBones(boneMap, j.neck),
    head: resolveBone(boneMap, j.head),
    snout: resolveBone(boneMap, j.snout),
    jaw: resolveBone(boneMap, j.jaw),
    nose: resolveBone(boneMap, j.nose),
    nostrilLeft: resolveBone(boneMap, j.nostrilLeft),
    nostrilRight: resolveBone(boneMap, j.nostrilRight),
    eyeLeft: resolveBone(boneMap, j.eyeLeft),
    eyeRight: resolveBone(boneMap, j.eyeRight),
    browLeft: resolveBone(boneMap, j.browLeft),
    browRight: resolveBone(boneMap, j.browRight),
    lidLeftUpper: resolveBone(boneMap, j.lidLeftUpper),
    lidLeftLower: resolveBone(boneMap, j.lidLeftLower),
    lidRightUpper: resolveBone(boneMap, j.lidRightUpper),
    lidRightLower: resolveBone(boneMap, j.lidRightLower),
    earLeft: resolveBones(boneMap, j.earLeft),
    earRight: resolveBones(boneMap, j.earRight),
  };

  const morphs = resolveMorphControls(gltf.scene, profile);
  const animations = gltf.animations || [];
  const clips = {
    breathe: resolveClip(animations, profile, 'breathe'),
    sniff: resolveClip(animations, profile, 'sniff'),
    leanIn: resolveClip(animations, profile, 'leanIn'),
    earToChest: resolveClip(animations, profile, 'earToChest'),
    look: resolveClip(animations, profile, 'look'),
    offended: resolveClip(animations, profile, 'offended'),
    walk: resolveClip(animations, profile, 'walk'),
    leave: resolveClip(animations, profile, 'leave'),
    attack: resolveClip(animations, profile, 'attack'),
    idle: resolveClip(animations, profile, 'idle'),
    blink: resolveClip(animations, profile, 'blink'),
  };

  const geo = headCoatMesh?.geometry;
  const hasAuthoredFurMask = Boolean(
    (profile.furMask?.vertexColorChannel && geo?.attributes?.color) ||
    (profile.furMask?.customAttribute && geo?.attributes?.[profile.furMask.customAttribute]),
  );

  const capabilities = {
    hasRealEyes: Boolean(eyeMeshes.length > 0 || (bound.eyeLeft && bound.eyeRight)),
    hasRealCorneas: corneaMeshes.length > 0,
    hasLids: Boolean((bound.lidLeftUpper && bound.lidRightUpper) || morphs.blink.length > 0),
    hasBrows: Boolean(bound.browLeft && bound.browRight),
    hasJaw: Boolean(bound.jaw || morphs.jaw.length > 0),
    hasNostrils: Boolean((bound.nostrilLeft && bound.nostrilRight) || morphs.sniff.length > 0),
    hasEars: Boolean(bound.earLeft.length > 0 && bound.earRight.length > 0),
    hasClips: animations.length > 0,
    hasAuthoredFurMask,
  };

  return {
    profile,
    boneMap,
    bones: bound,
    coatEntries,
    headCoatMesh,
    skinnedMeshes,
    allMeshes,
    eyeMeshes,
    corneaMeshes,
    lidMeshes,
    morphs,
    clips,
    animations,
    capabilities,
  };
}
