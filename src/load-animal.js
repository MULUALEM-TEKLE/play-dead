// One file, no dependency but three. A game copies this file.
//   const bear = await loadAnimal('black-bear', { base: '/animals', key });  // key: packed files; no key: plain GLB
//   scene.add(bear.scene);  bear.play('walk-medium-forward');  bear.update(dt);  // each frame
import { AnimationMixer, LoopOnce, LoopRepeat } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const MIN_SPEED = 0.05; // m/s. A manifest speed below this is measuring noise, not a gait.
const manifests = new Map(); // base|key -> Promise of the manifest
const shared = new Map(); // base|key|id -> { refs, ready, data }: one per animal, any number of copies
const cryptoKeys = new Map();

const hexBytes = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));

/** AES-GCM decrypt, then gunzip, of a packed file (12 byte IV, then ciphertext). `key` is 64 hex characters. Throws a clear error. */
export async function decryptPacked(buffer, key) {
  if (!/^[0-9a-f]{64}$/i.test(key || '')) throw new Error('animal key: expected 64 hex characters');
  if (!cryptoKeys.has(key)) cryptoKeys.set(key, crypto.subtle.importKey('raw', hexBytes(key), 'AES-GCM', false, ['decrypt']));
  const b = new Uint8Array(buffer);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12) }, await cryptoKeys.get(key), b.subarray(12));
  } catch {
    throw new Error('Cannot decrypt the packed file: wrong key, or the file is damaged or was packed with another key');
  }
  return new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function get(url, key) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return key ? decryptPacked(await r.arrayBuffer(), key) : r;
}

/** The manifest: models/manifest.json, or index.bin when a `key` is given. `fresh: true` skips the cache. */
export function loadManifest({ base = '/models', key, fresh = false } = {}) {
  const id = `${base}|${key || ''}`;
  if (fresh || !manifests.has(id)) {
    const p = key
      ? get(`${base}/index.bin`, key).then((b) => JSON.parse(new TextDecoder().decode(b)))
      : get(`${base}/manifest.json?t=${Date.now()}`).then((r) => r.json());
    manifests.set(id, p);
    p.catch(() => manifests.get(id) === p && manifests.delete(id));
  }
  return manifests.get(id);
}

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}
/** The 5 names that look most like `name`: those that contain it first, then by edit distance. */
function near(name, names) {
  const n = String(name).toLowerCase();
  const score = (x) => (x.includes(n) || n.includes(x) ? 0 : distance(n, x));
  return [...names].sort((a, b) => score(a) - score(b)).slice(0, 5).join(', ');
}

async function open(id, base, key) {
  const manifest = await loadManifest({ base, key });
  const facts = manifest.animals?.[id];
  if (!facts) throw new Error(`Unknown animal "${id}". Near: ${near(id, Object.keys(manifest.animals || {}))}`);
  const gltf = key
    ? await loader.parseAsync(await get(`${base}/${facts.file}`, key), `${base}/`)
    : await loader.loadAsync(`${base}/${id}/${id}.glb`);
  const geometries = new Set(), materials = new Set(), textures = new Set();
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    geometries.add(o.geometry);
    for (const m of [].concat(o.material)) {
      materials.add(m);
      if (m.alphaTest > 0) m.alphaToCoverage = true; // fur cards: no sparkle with MSAA
      if (m.userData?.depthWrite === false) m.depthWrite = false; // thin hair: glTF extras.depthWrite
      for (const t of Object.values(m)) if (t?.isTexture) textures.add(t);
    }
  });
  for (const t of textures) if (t.colorSpace === 'srgb') t.anisotropy = 8;
  const byName = new Map(gltf.animations.map((c) => [c.name, c]));
  const info = gltf.animations.map((c) => {
    const m = facts.clips?.find((x) => x.name === c.name) || {};
    return Object.freeze({ ...m, name: c.name, length: m.length ?? c.duration, loop: m.loop ?? false });
  });
  return { facts, scene: gltf.scene, byName, info, geometries, materials, textures };
}

/**
 * Load one animal. `base`: folder (default '/models'). `key`: 64 hex characters, reads the packed files (a1.bin, index.bin).
 * Loading the same animal again gives an independent copy that shares geometry, materials and textures.
 */
export async function loadAnimal(id, { base = '/models', key } = {}) {
  const sid = `${base}|${key || ''}|${id}`;
  let entry = shared.get(sid);
  if (!entry) {
    entry = { refs: 0, ready: open(id, base, key), data: null };
    shared.set(sid, entry);
    entry.ready.catch(() => shared.get(sid) === entry && shared.delete(sid));
  }
  entry.refs++; // at once, so that a dispose of another copy cannot free the data while this one waits
  try { entry.data = await entry.ready; } catch (e) { entry.refs--; throw e; }
  return new Animal(entry, id, sid);
}

class Animal {
  #entry; #sid; #mixer = null; #cur = null; #fading = []; #rest = []; #gone = false;

  constructor(entry, id, sid) {
    this.#entry = entry; this.#sid = sid;
    this.id = id;
    this.facts = entry.data.facts; // the manifest entry
    this.clips = entry.data.info; // [{ name, length, loop, speed?, group?, ... }]
    this.scene = clone(entry.data.scene);
    this.scene.traverse((o) => {
      if (o.isBone) this.#rest.push([o, o.position.clone(), o.quaternion.clone(), o.scale.clone()]);
      if (o.isMesh) o.frustumCulled = false; // skinned bounds are not trusted
    });
  }

  /** The clip to show first (manifest `defaultClip`; else the first clip). */
  get defaultClip() { return this.facts.defaultClip ?? this.clips[0]?.name ?? null; }

  /** The name of the running clip, or null. */
  get current() { return this.#cur?.name ?? null; }

  #find(name) {
    const info = this.clips.find((c) => c.name === name);
    if (!info) throw new Error(`${this.id} has no clip "${name}". Near: ${near(name, this.clips.map((c) => c.name))}`);
    return info;
  }

  /** The THREE.AnimationClip of that name. */
  clip(name) { this.#find(name); return this.#entry.data.byName.get(name); }

  /** Metres per second at which the feet match the ground, from the manifest (`speedFrom` says how it was measured). null if there is none. */
  speed(name) {
    const s = this.#find(name).speed;
    return s >= MIN_SPEED ? s : null;
  }

  /**
   * Play a clip and blend from the running one (`fade` seconds; the first clip starts at once).
   * `loop`: default from the manifest. A clip that is no loop ends on its last pose and calls `onEnd(name)`.
   * `timeScale`: speed factor. `groundSpeed` (m/s): sets the time scale so that the feet match that speed; it wins over `timeScale`.
   * Playing the clip that already runs only changes the time scale. A loop that follows a loop keeps its phase (walk to run).
   */
  play(name, { fade = 0.25, loop, timeScale = 1, groundSpeed, onEnd } = {}) {
    const info = this.#find(name);
    let scale = timeScale;
    if (groundSpeed != null) {
      const s = this.speed(name);
      if (s) scale = groundSpeed / s;
      else console.warn(`${this.id}: clip "${name}" has no speed in the manifest, groundSpeed is ignored`);
    }
    const cur = this.#cur;
    if (cur?.name === name && !cur.done) { cur.action.setEffectiveTimeScale(scale); cur.onEnd = onEnd; return this; }

    const mixer = this.#mixer ??= this.#makeMixer();
    const action = mixer.clipAction(this.#entry.data.byName.get(name));
    const looping = loop ?? info.loop;
    const length = action.getClip().duration;
    const phase = cur && !cur.done && cur.looping && looping ? (cur.action.time % cur.action.getClip().duration) / cur.action.getClip().duration : 0;
    this.#fading = this.#fading.filter((f) => f.action !== action);
    action.reset().setLoop(looping ? LoopRepeat : LoopOnce, Infinity);
    action.clampWhenFinished = true;
    action.time = phase * length;
    action.setEffectiveTimeScale(scale).setEffectiveWeight(1).play();
    if (cur && cur.action !== action) {
      if (fade > 0) { cur.action.crossFadeTo(action, fade, false); this.#fading.push({ action: cur.action, left: fade }); } // also from the held last pose
      else cur.action.stop();
    }
    this.#cur = { name, action, looping, onEnd, done: false };
    return this;
  }

  #makeMixer() {
    const mixer = new AnimationMixer(this.scene);
    mixer.addEventListener('finished', (e) => {
      if (e.action !== this.#cur?.action) return;
      this.#cur.done = true;
      this.#cur.onEnd?.(this.#cur.name);
    });
    return mixer;
  }

  /** Call every frame with the seconds since the last frame. */
  update(dt) {
    if (!this.#mixer) return;
    this.#mixer.update(dt);
    this.#fading = this.#fading.filter((f) => ((f.left -= dt) > 0 ? true : (f.action.stop(), false)));
  }

  /** Puts every bone back to the transform that it had at load time. Never call skeleton.pose(): meshopt puts a scale in the inverse bind matrices. */
  resetPose() {
    for (const [b, p, q, s] of this.#rest) { b.position.copy(p); b.quaternion.copy(q); b.scale.copy(s); }
  }

  /** Frees this copy. The shared geometry, materials and textures go with the last copy. */
  dispose() {
    if (this.#gone) return;
    this.#gone = true;
    this.#mixer?.stopAllAction();
    this.#mixer?.uncacheRoot(this.scene);
    this.#cur = null; this.#fading = [];
    this.scene.removeFromParent();
    this.scene.traverse((o) => o.skeleton?.dispose());
    const e = this.#entry;
    if (--e.refs > 0) return;
    if (shared.get(this.#sid) === e) shared.delete(this.#sid);
    for (const g of e.data.geometries) g.dispose();
    for (const m of e.data.materials) m.dispose();
    for (const t of e.data.textures) t.dispose();
  }
}
