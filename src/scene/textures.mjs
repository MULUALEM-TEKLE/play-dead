/**
 * Procedural handcrafted felt, stitched wool, cut-paper cardstock, woodgrain,
 * quilted snow, and cotton steam textures for Play Dead.
 *
 * 100% own procedural canvas textures (zero external asset downloads).
 */

import * as THREE from 'three';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(size = 512) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return canvas;
}

function toTexture(canvas, { srgb = true, repeat = [1, 1] } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat[0], repeat[1]);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Wool felt albedo + bump textures with layered fibers and subtle mottling.
 */
export function createFeltTextures(baseHex, darkHex, lightHex, seed = 101, repeat = [2, 2]) {
  const size = 512;
  const colorCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const cctx = colorCanvas.getContext('2d');
  const bctx = bumpCanvas.getContext('2d');
  const rand = mulberry32(seed);

  cctx.fillStyle = baseHex;
  cctx.fillRect(0, 0, size, size);

  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Soft mottled wool clouds
  for (let i = 0; i < 180; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 18 + rand() * 55;
    const g = cctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, rand() > 0.5 ? lightHex : darkHex);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    cctx.globalAlpha = 0.08 + rand() * 0.07;
    cctx.fillStyle = g;
    cctx.beginPath();
    cctx.arc(x, y, r, 0, Math.PI * 2);
    cctx.fill();
  }

  // Dense tiny felted wool fibers (wrapped seamlessly)
  cctx.lineCap = 'round';
  bctx.lineCap = 'round';
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const len = 5 + rand() * 14;
    const angle = rand() * Math.PI * 2;
    const curve = (rand() - 0.5) * 5;
    const x2 = x + Math.cos(angle) * len;
    const y2 = y + Math.sin(angle) * len;
    const cx = (x + x2) * 0.5 - Math.sin(angle) * curve;
    const cy = (y + y2) * 0.5 + Math.cos(angle) * curve;

    const pick = rand();
    cctx.strokeStyle = pick < 0.45 ? darkHex : pick < 0.88 ? lightHex : '#fff4e3';
    cctx.globalAlpha = pick > 0.88 ? 0.12 : 0.22;
    cctx.lineWidth = 0.7 + rand() * 1.1;

    cctx.beginPath();
    cctx.moveTo(x, y);
    cctx.quadraticCurveTo(cx, cy, x2, y2);
    cctx.stroke();

    const shade = Math.floor(96 + rand() * 120);
    bctx.strokeStyle = `rgb(${shade},${shade},${shade})`;
    bctx.globalAlpha = 0.35;
    bctx.lineWidth = 0.8 + rand() * 1.1;
    bctx.beginPath();
    bctx.moveTo(x, y);
    bctx.quadraticCurveTo(cx, cy, x2, y2);
    bctx.stroke();
  }

  cctx.globalAlpha = 1;
  bctx.globalAlpha = 1;

  return {
    map: toTexture(colorCanvas, { srgb: true, repeat }),
    bumpMap: toTexture(bumpCanvas, { srgb: false, repeat }),
  };
}

/**
 * Cream felt texture with hand-stitched oval border / running seam.
 */
export function createStitchedPatchTexture(baseHex = '#ead8bc', stitchHex = '#7c5338', seed = 202) {
  const size = 512;
  const { map, bumpMap } = createFeltTextures(baseHex, '#d1ba97', '#f7ebd7', seed, [1, 1]);
  const canvas = map.image;
  const ctx = canvas.getContext('2d');

  // Subtle hand-sewn blanket/running stitch inset
  ctx.save();
  ctx.strokeStyle = stitchHex;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.setLineDash([12, 12]);
  ctx.globalAlpha = 0.75;
  ctx.beginPath();
  ctx.ellipse(size * 0.5, size * 0.5, size * 0.41, size * 0.41, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Vertical handmade center seam hint
  ctx.lineWidth = 3;
  ctx.setLineDash([10, 11]);
  ctx.globalAlpha = 0.35;
  ctx.beginPath();
  ctx.moveTo(size * 0.5, size * 0.14);
  ctx.lineTo(size * 0.5, size * 0.86);
  ctx.stroke();
  ctx.restore();

  map.needsUpdate = true;
  return { map, bumpMap };
}

/**
 * Warm storybook woven wool tartan scarf texture.
 */
export function createScarfTexture(seed = 303) {
  const size = 512;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(seed);

  ctx.fillStyle = '#9e3226';
  ctx.fillRect(0, 0, size, size);

  // Tartan bands
  const bands = [
    { pos: 40, w: 48, color: 'rgba(34, 62, 54, 0.72)' },
    { pos: 140, w: 14, color: 'rgba(232, 191, 114, 0.85)' },
    { pos: 210, w: 72, color: 'rgba(54, 18, 16, 0.55)' },
    { pos: 330, w: 48, color: 'rgba(34, 62, 54, 0.72)' },
    { pos: 430, w: 14, color: 'rgba(232, 191, 114, 0.85)' },
  ];
  for (const b of bands) {
    ctx.fillStyle = b.color;
    ctx.fillRect(b.pos, 0, b.w, size);
    ctx.fillRect(0, b.pos, size, b.w);
  }

  // Woven yarn threads
  for (let i = 0; i < 3600; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const horiz = rand() > 0.5;
    ctx.strokeStyle = rand() > 0.5 ? 'rgba(255,240,220,0.12)' : 'rgba(25,10,8,0.14)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (horiz ? 14 : 0), y + (horiz ? 0 : 14));
    ctx.stroke();
  }

  return toTexture(canvas, { srgb: true, repeat: [2, 1] });
}

/**
 * Hand-cut paper cardstock texture for pines, moon, and theatre scenery.
 */
export function createCardstockTextures(baseHex, fleckDark, fleckLight, seed = 404, repeat = [1, 1]) {
  const size = 512;
  const colorCanvas = makeCanvas(size);
  const bumpCanvas = makeCanvas(size);
  const cctx = colorCanvas.getContext('2d');
  const bctx = bumpCanvas.getContext('2d');
  const rand = mulberry32(seed);

  cctx.fillStyle = baseHex;
  cctx.fillRect(0, 0, size, size);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);

  // Subtle vertical laid-paper ribs
  for (let y = 0; y < size; y += 6) {
    bctx.fillStyle = y % 12 === 0 ? '#8a8a8a' : '#767676';
    bctx.fillRect(0, y, size, 2);
  }

  // Paper fibers & flecks
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.8 + rand() * 2.2;
    cctx.fillStyle = rand() > 0.5 ? fleckLight : fleckDark;
    cctx.globalAlpha = 0.14;
    cctx.fillRect(x, y, r * 2.2, r * 0.9);
  }
  cctx.globalAlpha = 1;

  return {
    map: toTexture(colorCanvas, { srgb: true, repeat }),
    bumpMap: toTexture(bumpCanvas, { srgb: false, repeat }),
  };
}

/**
 * Quilted snowbank texture with subtle cool shadows and tiny snow sparkles.
 */
export function createSnowTextures(seed = 505) {
  const size = 512;
  const { map, bumpMap } = createFeltTextures('#e6eef5', '#c5d7e8', '#ffffff', seed, [4, 4]);
  const ctx = map.image.getContext('2d');
  const rand = mulberry32(seed + 19);

  // Tiny moonlight ice sparkles
  for (let i = 0; i < 420; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.7 + rand() * 1.4;
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  map.needsUpdate = true;
  return { map, bumpMap };
}

/**
 * Warm puppet-theatre walnut woodgrain texture.
 */
export function createWoodTexture(seed = 606) {
  const size = 512;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const rand = mulberry32(seed);

  ctx.fillStyle = '#472c1d';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 260; i++) {
    const x = rand() * size;
    ctx.strokeStyle = rand() > 0.45 ? 'rgba(28,15,9,0.34)' : 'rgba(122,78,48,0.22)';
    ctx.lineWidth = 1 + rand() * 3.5;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + (rand() - 0.5) * 20, size * 0.33, x + (rand() - 0.5) * 20, size * 0.66, x, size);
    ctx.stroke();
  }
  return toTexture(canvas, { srgb: true, repeat: [1, 2] });
}

/**
 * Soft billowy cotton-cloud alpha texture for cold-air breath steam.
 */
export function createSteamTexture() {
  const size = 256;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);

  const puffs = [
    [128, 128, 92, 0.55],
    [96, 118, 66, 0.45],
    [160, 122, 64, 0.45],
    [128, 96, 62, 0.4],
    [124, 152, 58, 0.35],
  ];
  for (const [x, y, r, a] of puffs) {
    const g = ctx.createRadialGradient(x, y, r * 0.08, x, y, r);
    g.addColorStop(0, `rgba(244, 250, 255, ${a})`);
    g.addColorStop(0.55, `rgba(220, 236, 250, ${a * 0.55})`);
    g.addColorStop(1, 'rgba(210, 230, 248, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  return toTexture(canvas, { srgb: true, repeat: [1, 1] });
}

/**
 * Hand-cut paper snowflake texture.
 */
export function createSnowflakeTexture() {
  const size = 128;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  ctx.translate(size / 2, size / 2);
  ctx.fillStyle = '#f5f9ff';

  // Charming paper-cut 6-point star flake
  for (let i = 0; i < 6; i++) {
    ctx.save();
    ctx.rotate((i * Math.PI) / 3);
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(10, -24);
    ctx.lineTo(4, -50);
    ctx.lineTo(0, -56);
    ctx.lineTo(-4, -50);
    ctx.lineTo(-10, -24);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
  ctx.beginPath();
  ctx.arc(0, 0, 14, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Hand-painted glossy glass button eye texture (warm amber iris, dark pupil, bright twin catchlights).
 */
export function createBearEyeTexture() {
  const size = 256;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');

  // Deep chestnut-amber iris base
  const g = ctx.createRadialGradient(128, 128, 22, 128, 128, 126);
  g.addColorStop(0, '#140c08');
  g.addColorStop(0.46, '#1a0f0a');
  g.addColorStop(0.54, '#7a451c');
  g.addColorStop(0.76, '#b86c29');
  g.addColorStop(0.92, '#4a2610');
  g.addColorStop(1, '#1d100a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // Crisp button-glass twin catchlights (painted gently so eyes read warmly at every angle)
  ctx.fillStyle = 'rgba(255, 250, 240, 0.92)';
  ctx.beginPath();
  ctx.ellipse(96, 94, 22, 18, -0.4, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(255, 246, 232, 0.65)';
  ctx.beginPath();
  ctx.arc(154, 146, 9, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
