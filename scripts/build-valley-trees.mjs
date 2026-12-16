#!/usr/bin/env node
/**
 * Generate natural winter spruce GLB files for Play Dead (`--scene valley`)
 * using TreeGen Studio (ProcThreeTree, MIT) and this repo's single Three.js
 * version (0.175.0).
 *
 * Outputs (gitignored under assets/own/):
 *   - assets/own/valley-spruce-hero-a.glb  (Blue Spruce, near hero LOD)
 *   - assets/own/valley-spruce-hero-b.glb  (Norway Spruce, near hero LOD)
 *   - assets/own/valley-spruce-mid.glb     (Engelmann/White Spruce, midground LOD)
 *
 * Usage:
 *   node scripts/build-valley-trees.mjs [--treegen-dir /path/to/ProcThreeTree]
 *
 * Snow is NOT baked with TreeGen's "Snow covered" preset; our valley shader
 * accumulates snow physically on upward-facing branch tops at runtime.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const OUT_DIR = path.join(REPO_ROOT, 'assets', 'own');

function readArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  const prefix = `${flag}=`;
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function findTreeGenDir() {
  const explicit = readArg('--treegen-dir') || process.env.TREEGEN_DIR;
  const candidates = [
    explicit,
    path.join(REPO_ROOT, '_', 'vendor', 'ProcThreeTree'),
    '/Users/xar/Library/Application Support/orca/agy-sessions/590a51c515016f5566384136fce7bfca/brain/bdf37dbd-9137-427d-9cd5-844096b5f6b9/scratch/vendor/ProcThreeTree',
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'src', 'index.js'))) {
      return path.resolve(dir);
    }
  }
  throw new Error(
    'ProcThreeTree source not found. Pass --treegen-dir /path/to/ProcThreeTree or set TREEGEN_DIR.',
  );
}

// --- Minimal pure-Node PNG encoder (RGBA 8-bit, zlib deflate) ---
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePngRgba(rgba, width, height, { forceOpaque = false } = {}) {
  const rowBytes = width * 4;
  const raw = Buffer.alloc((rowBytes + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const dstOff = y * (rowBytes + 1);
    raw[dstOff] = 0; // filter None
    const srcOff = y * rowBytes;
    for (let x = 0; x < rowBytes; x += 4) {
      raw[dstOff + 1 + x] = rgba[srcOff + x];
      raw[dstOff + 1 + x + 1] = rgba[srcOff + x + 1];
      raw[dstOff + 1 + x + 2] = rgba[srcOff + x + 2];
      raw[dstOff + 1 + x + 3] = forceOpaque ? 255 : rgba[srcOff + x + 3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- Pure-Node glTF 2.0 binary (.glb) packer ---
function packTreeToGlb(model, maps, name) {
  const binParts = [];
  let binLength = 0;

  const bufferViews = [];
  const accessors = [];
  const images = [];
  const samplers = [
    { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }, // Repeat (bark)
    { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 }, // Clamp (leaf)
  ];
  const textures = [];
  const materials = [];
  const meshes = [];
  const nodes = [];

  function pushBin(uint8, target) {
    const pad = (4 - (binLength & 3)) & 3;
    if (pad) {
      binParts.push(Buffer.alloc(pad));
      binLength += pad;
    }
    const byteOffset = binLength;
    const buf = Buffer.from(uint8.buffer, uint8.byteOffset, uint8.byteLength);
    binParts.push(buf);
    binLength += buf.length;
    const view = { buffer: 0, byteOffset, byteLength: buf.length };
    if (target) view.target = target;
    bufferViews.push(view);
    return bufferViews.length - 1;
  }

  function addTexture(dataTex, samplerIdx, forceOpaque) {
    const { data, width, height } = dataTex.image;
    const png = encodePngRgba(data, width, height, { forceOpaque });
    const bv = pushBin(png);
    images.push({ bufferView: bv, mimeType: 'image/png' });
    textures.push({ sampler: samplerIdx, source: images.length - 1 });
    return textures.length - 1;
  }

  function addFloatAccessor(arr, itemSize, computeBounds) {
    const f32 = arr instanceof Float32Array ? arr : new Float32Array(arr);
    const bv = pushBin(new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength), 34962);
    const type = itemSize === 2 ? 'VEC2' : itemSize === 3 ? 'VEC3' : itemSize === 4 ? 'VEC4' : 'SCALAR';
    const acc = {
      bufferView: bv,
      componentType: 5126, // FLOAT
      count: f32.length / itemSize,
      type,
    };
    if (computeBounds) {
      const min = new Array(itemSize).fill(Infinity);
      const max = new Array(itemSize).fill(-Infinity);
      for (let i = 0; i < f32.length; i += itemSize) {
        for (let k = 0; k < itemSize; k += 1) {
          const v = f32[i + k];
          if (v < min[k]) min[k] = v;
          if (v > max[k]) max[k] = v;
        }
      }
      acc.min = min;
      acc.max = max;
    }
    accessors.push(acc);
    return accessors.length - 1;
  }

  function addIndexAccessor(indexAttr) {
    const count = indexAttr.count;
    let maxIdx = 0;
    for (let i = 0; i < count; i += 1) {
      const v = indexAttr.array[i];
      if (v > maxIdx) maxIdx = v;
    }
    const useU16 = maxIdx < 65535;
    const typed = useU16 ? new Uint16Array(indexAttr.array) : new Uint32Array(indexAttr.array);
    const bv = pushBin(new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength), 34963);
    accessors.push({
      bufferView: bv,
      componentType: useU16 ? 5123 : 5125,
      count,
      type: 'SCALAR',
    });
    return accessors.length - 1;
  }

  for (const kind of ['bark', 'leaf']) {
    const meshObj = model.children.find((c) => c.isMesh && c.name === kind);
    if (!meshObj || !meshObj.geometry?.index?.count) continue;

    const geo = meshObj.geometry;
    const isLeaf = kind === 'leaf';
    const kindMaps = maps[kind];
    const samplerIdx = isLeaf ? 1 : 0;

    const albedoIdx = addTexture(kindMaps.albedo, samplerIdx, !isLeaf);
    const normalIdx = addTexture(kindMaps.normal, samplerIdx, true);
    const ormIdx = addTexture(kindMaps.orm, samplerIdx, true);

    const mat = {
      name: kind,
      pbrMetallicRoughness: {
        baseColorFactor: [1, 1, 1, 1],
        baseColorTexture: { index: albedoIdx },
        metallicFactor: 0.0,
        roughnessFactor: 1.0,
        metallicRoughnessTexture: { index: ormIdx },
      },
      normalTexture: { index: normalIdx, scale: 1.0 },
      occlusionTexture: { index: ormIdx, strength: 1.0 },
      alphaMode: isLeaf ? 'MASK' : 'OPAQUE',
      doubleSided: isLeaf,
    };
    if (isLeaf) mat.alphaCutoff = 0.42;
    materials.push(mat);
    const matIdx = materials.length - 1;

    const posAttr = geo.attributes.position;
    const norAttr = geo.attributes.normal;
    const uvAttr = geo.attributes.uv;
    const colAttr = geo.attributes.color;

    const attributes = {
      POSITION: addFloatAccessor(posAttr.array, 3, true),
    };
    if (norAttr) attributes.NORMAL = addFloatAccessor(norAttr.array, 3, false);
    if (uvAttr) attributes.TEXCOORD_0 = addFloatAccessor(uvAttr.array, 2, false);
    if (colAttr) {
      // Ensure 3-component linear float colors
      const cCount = colAttr.count;
      const cArr = new Float32Array(cCount * 3);
      for (let i = 0; i < cCount; i += 1) {
        cArr[i * 3] = colAttr.getX(i);
        cArr[i * 3 + 1] = colAttr.getY(i);
        cArr[i * 3 + 2] = colAttr.getZ(i);
      }
      attributes.COLOR_0 = addFloatAccessor(cArr, 3, false);
    }

    const indices = addIndexAccessor(geo.index);
    meshes.push({
      name: kind,
      primitives: [{ attributes, indices, material: matIdx, mode: 4 }],
    });
    nodes.push({ name: kind, mesh: meshes.length - 1 });
  }

  // Pad binary chunk to 4-byte boundary
  const binPad = (4 - (binLength & 3)) & 3;
  if (binPad) {
    binParts.push(Buffer.alloc(binPad));
    binLength += binPad;
  }
  const binBuf = Buffer.concat(binParts);

  const gltf = {
    asset: {
      version: '2.0',
      generator: 'Play Dead valley tree builder (TreeGen Studio MIT + Three.js 0.175.0)',
    },
    scene: 0,
    scenes: [{ name, nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    materials,
    textures,
    images,
    samplers,
    accessors,
    bufferViews,
    buffers: [{ byteLength: binBuf.length }],
  };

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPad = (4 - (jsonBuf.length & 3)) & 3;
  if (jsonPad) {
    jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  }

  const totalLength = 12 + 8 + jsonBuf.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonBuf.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binBuf.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuf]);
}

async function main() {
  const treeGenDir = findTreeGenDir();
  // Ensure TreeGen resolves our repo's single three@0.175.0
  const vendorModules = path.join(treeGenDir, 'node_modules');
  if (!fs.existsSync(vendorModules)) {
    fs.symlinkSync(path.join(REPO_ROOT, 'node_modules'), vendorModules);
  }

  const treeGen = await import(pathToFileURL(path.join(treeGenDir, 'src', 'index.js')).href);
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const specs = [
    {
      file: 'valley-spruce-hero-a.glb',
      name: 'BlueSpruceHero',
      recipe: {
        species: 'Blue Spruce',
        seed: 755,
        height: 15.0,
        radius: 0.30,
        leaf: '#2f5249',
        tips: '#58786d',
        resolution: 512,
        barkResolution: 256,
      },
      lodFactor: 0.13,
    },
    {
      file: 'valley-spruce-hero-b.glb',
      name: 'NorwaySpruceHero',
      recipe: {
        species: 'Norway Spruce',
        seed: 412,
        height: 16.5,
        radius: 0.32,
        leaf: '#264439',
        tips: '#4a6b5c',
        resolution: 512,
        barkResolution: 256,
      },
      lodFactor: 0.13,
    },
    {
      file: 'valley-spruce-mid.glb',
      name: 'WhiteSpruceMid',
      recipe: {
        species: 'White Spruce',
        seed: 908,
        height: 14.0,
        radius: 0.26,
        leaf: '#2b4a42',
        tips: '#517066',
        resolution: 256,
        barkResolution: 256,
      },
      lodFactor: 0.018,
    },
  ];

  for (const spec of specs) {
    const t0 = Date.now();
    const tree = treeGen.createTree(spec.recipe);
    const lod = treeGen.createMeshLOD(tree, spec.lodFactor);
    const glb = packTreeToGlb(lod, tree.maps, spec.name);
    const outPath = path.join(OUT_DIR, spec.file);
    fs.writeFileSync(outPath, glb);

    const triCounts = lod.children
      .filter((c) => c.isMesh)
      .map((c) => `${c.name}=${Math.round((c.geometry.index?.count || 0) / 3)}`);
    console.log(
      `[valley-trees] wrote ${path.relative(REPO_ROOT, outPath)} (${(glb.length / 1024).toFixed(0)} KB, ${triCounts.join(', ')}, ${Date.now() - t0} ms)`,
    );
    lod.dispose();
    tree.dispose();
  }
}

main().catch((err) => {
  console.error('[valley-trees] failed:', err);
  process.exit(1);
});
