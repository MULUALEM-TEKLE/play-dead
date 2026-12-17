// Draws the caught attack from AttackDirector state: lunge and shake on the
// stage canvas (CSS transform only), torn claw marks or cracked glass where the
// 3D bear or eagle hits the lens, and red edges that pulse at the heart rate.
// The animals are never drawn here.
// No gore: red light and torn screen only. Every mark is drawn once at warm-up.
import { beatPulse } from '../game/attack.mjs';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Seeded so every take shows the same marks.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// The paw's arc on screen: a quadratic through its first tracked point, the
// hit point at mid screen and an end mirrored across the hit with the same bend.
function swipeArc(from, at, tangent, n = 56) {
  const ax = at[0] - from[0], ay = at[1] - from[1];
  const chord = Math.atan2(ay, ax);
  // ponytail: the bend is clamped; a paw path that hooks still draws a gentle arc.
  const raw = tangent == null ? 0.2 : Math.atan2(Math.sin(tangent - chord), Math.cos(tangent - chord));
  const turn = Math.max(-0.22, Math.min(0.22, raw));
  const a = chord + 2 * turn, len = Math.hypot(ax, ay);
  const end = [at[0] + Math.cos(a) * len, at[1] + Math.sin(a) * len];
  const c = [2 * at[0] - (from[0] + end[0]) / 2, 2 * at[1] - (from[1] + end[1]) / 2];
  return Array.from({ length: n }, (_, i) => {
    const u = i / (n - 1), v = 1 - u;
    return [v * v * from[0] + 2 * u * v * c[0] + u * u * end[0], v * v * from[1] + 2 * u * v * c[1] + u * u * end[1]];
  });
}

// One claw tear along a centre line: tapered at both ends and deepest in the
// middle, its rim broken in straight facets like cracked glass, the upper
// edge catching the light and fine cracks running off it.
function clawTear(ctx, line, width, rand, reveal) {
  const n = line.length, m = Math.max(2, Math.round(n * reveal));
  const left = [], right = [], depth = [];
  for (let i = 0; i < n; i++) {
    const [x0, y0] = line[Math.max(0, i - 1)], [x1, y1] = line[Math.min(n - 1, i + 1)];
    const len = Math.hypot(x1 - x0, y1 - y0) || 1;
    const nx = -(y1 - y0) / len, ny = (x1 - x0) / len;
    const u = i / (n - 1);
    const taper = Math.sin(Math.PI * u) ** 0.85;
    // Facets: hold a width over a few points, then break to a new one.
    const jagL = 0.7 + 0.6 * rand(), jagR = 0.7 + 0.6 * rand(), crack = rand(), dir = rand();
    const wl = width * taper * jagL, wr = width * taper * jagR;
    left.push([line[i][0] + nx * wl, line[i][1] + ny * wl, nx, ny, crack, dir, taper]);
    right.push([line[i][0] - nx * wr, line[i][1] - ny * wr, -nx, -ny, crack, dir, taper]);
    depth.push(taper);
  }
  const L = left.slice(0, m), R = right.slice(0, m);
  const outline = (grow) => {
    ctx.beginPath();
    [...L, ...[...R].reverse()].forEach(([x, y, nx, ny,,, k], i) => {
      const px = x + nx * grow * k, py = y + ny * grow * k;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    });
    ctx.closePath();
  };
  // Lifted film around the cut, then the cut, then its dark core.
  ctx.fillStyle = 'rgba(214, 222, 228, 0.16)';
  outline(width * 0.45);
  ctx.fill();
  ctx.fillStyle = '#100b0a';
  outline(0);
  ctx.fill();
  ctx.lineCap = 'round';
  for (let i = 1; i < m; i++) {
    ctx.strokeStyle = `rgba(0, 0, 0, ${0.7 * depth[i]})`;
    ctx.lineWidth = width * 0.9 * depth[i];
    ctx.beginPath();
    ctx.moveTo(...line[i - 1]);
    ctx.lineTo(...line[i]);
    ctx.stroke();
  }
  // Light on the upper rim, shade on the lower one.
  const edge = (pts, style, w) => {
    ctx.strokeStyle = style;
    ctx.lineWidth = w;
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
  };
  const upper = L[Math.floor(m / 2)][1] < R[Math.floor(m / 2)][1] ? [L, R] : [R, L];
  edge(upper[0], 'rgba(255, 252, 244, 0.92)', Math.max(1, width * 0.12));
  edge(upper[1], 'rgba(120, 132, 140, 0.55)', Math.max(1, width * 0.1));
  // Hairline cracks off the rim.
  ctx.lineWidth = 1;
  for (const pts of [L, R]) {
    for (const [x, y, nx, ny, crack, dir, k] of pts) {
      if (crack > 0.16 || k < 0.2) continue;
      const reach = width * (0.6 + 2.2 * k * (crack / 0.16));
      const bend = (dir - 0.5) * 1.1;
      const ex = x + (nx * Math.cos(bend) - ny * Math.sin(bend)) * reach;
      const ey = y + (ny * Math.cos(bend) + nx * Math.sin(bend)) * reach;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(ex, ey); ctx.stroke();
    }
  }
}

// Four tears side by side along the arc, the middle two longest.
const CLAWS = [
  { off: -1.55, from: 0.10, to: 0.84, w: 0.82 },
  { off: -0.5, from: 0.04, to: 0.95, w: 1 },
  { off: 0.5, from: 0.06, to: 0.97, w: 1 },
  { off: 1.6, from: 0.16, to: 0.9, w: 0.75 },
];
const CLAW_STAGGER = 0.012; // seconds between claws, in swipe order

function drawClawMarks(ctx, arc, s, t, hitAt) {
  const n = arc.length;
  const normals = arc.map((p, i) => {
    const a = arc[Math.max(0, i - 1)], b = arc[Math.min(n - 1, i + 1)];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [-(b[1] - a[1]) / len, (b[0] - a[0]) / len];
  });
  CLAWS.forEach((claw, k) => {
    const start = hitAt + k * CLAW_STAGGER;
    if (t < start) return;
    // Half the tear opens at the hit behind the paw; the rest follows it.
    const reveal = 0.5 + 0.5 * smooth(start, start + 0.09, t);
    const i0 = Math.floor(claw.from * (n - 1)), i1 = Math.ceil(claw.to * (n - 1));
    const line = [];
    for (let i = i0; i <= i1; i++) {
      // The claws spread a little in the middle of the stroke.
      const u = (i - i0) / (i1 - i0);
      const off = claw.off * s * 0.036 * (0.85 + 0.3 * Math.sin(Math.PI * u));
      line.push([arc[i][0] + normals[i][0] * off, arc[i][1] + normals[i][1] * off]);
    }
    clawTear(ctx, line, s * 0.0125 * claw.w, rng(31 + k * 17), reveal);
  });
}

function drawCrack(w, h, cx, cy) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  const rand = rng(11);
  const s = Math.min(w, h);
  ctx.lineCap = 'round';
  const line = (pts, width, alpha) => {
    ctx.beginPath();
    pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.strokeStyle = `rgba(20, 26, 30, ${alpha * 0.55})`;
    ctx.lineWidth = width + 1.5;
    ctx.stroke();
    ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  // Radial cracks with branches.
  for (let i = 0; i < 13; i++) {
    let a = (i / 13) * Math.PI * 2 + rand() * 0.4;
    let x = cx, y = cy;
    const pts = [[x, y]];
    const reach = s * (0.35 + rand() * 0.55);
    for (let d = 0; d < reach;) {
      const step = s * (0.02 + rand() * 0.04);
      a += (rand() - 0.5) * 0.35;
      x += Math.cos(a) * step; y += Math.sin(a) * step; d += step;
      pts.push([x, y]);
      if (rand() < 0.12) {
        const b = a + (rand() < 0.5 ? -1 : 1) * (0.5 + rand() * 0.5);
        line([[x, y], [x + Math.cos(b) * step * 3, y + Math.sin(b) * step * 3]], 1.2, 0.6);
      }
    }
    line(pts, 2 - i % 2 * 0.6, 0.85);
  }
  // Concentric breaks near the hit.
  for (const r of [0.045, 0.09, 0.16]) {
    for (let i = 0; i < 13; i++) {
      if (rand() < 0.35) continue;
      const a0 = (i / 13) * Math.PI * 2, a1 = a0 + Math.PI * 2 / 13;
      const rr = s * r * (0.85 + rand() * 0.3);
      line([[cx + Math.cos(a0) * rr, cy + Math.sin(a0) * rr], [cx + Math.cos(a1) * rr * 1.04, cy + Math.sin(a1) * rr * 1.04]], 1.3, 0.7);
    }
  }
  // Crushed centre.
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, s * 0.05);
  g.addColorStop(0, 'rgba(255,255,255,0.75)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(cx - s * 0.05, cy - s * 0.05, s * 0.1, s * 0.1);
  return c;
}

function drawRed(w, h) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.22, w / 2, h / 2, Math.hypot(w, h) * 0.52);
  g.addColorStop(0, 'rgba(160, 12, 14, 0)');
  g.addColorStop(0.45, 'rgba(160, 12, 14, 0.38)');
  g.addColorStop(1, 'rgba(120, 0, 8, 0.92)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // The bleed comes in from the sides.
  for (const [x0, x1] of [[0, w * 0.32], [w, w * 0.68]]) {
    const side = ctx.createLinearGradient(x0, 0, x1, 0);
    side.addColorStop(0, 'rgba(140, 4, 10, 0.75)');
    side.addColorStop(1, 'rgba(140, 4, 10, 0)');
    ctx.fillStyle = side;
    ctx.fillRect(0, 0, w, h);
  }
  return c;
}

export class AttackOverlay {
  constructor(canvas, stageCanvas, heart) {
    this.canvas = canvas;
    this.stage = stageCanvas;
    this.heart = heart;
    this.ctx = canvas.getContext('2d');
    this.reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.w = 0;
    this.shown = false;
  }

  // Draw every mark once before play so the hit frame only blits.
  warm(w = innerWidth, h = innerHeight) {
    if (w === this.w && h === this.h) return;
    this.w = this.canvas.width = w;
    this.h = this.canvas.height = h;
    const s = Math.min(w, h);
    this.hit = [w * 0.5, h * 0.42];
    this.crack = drawCrack(w, h, ...this.hit);
    // Make the claw canvas and run its drawing once, so the hit frame allocates nothing.
    this.clawCanvas = new OffscreenCanvas(w, h);
    drawClawMarks(this.clawCanvas.getContext('2d'), swipeArc([w * 0.9, 0], [w / 2, h / 2], null), s, 1, 0);
    this.ctx.drawImage(this.clawCanvas, 0, 0);
    this.clawCanvas.getContext('2d').clearRect(0, 0, w, h);
    this.red = drawRed(w, h);
    this.ctx.drawImage(this.crack, 0, 0);
    this.ctx.drawImage(this.red, 0, 0);
    this.ctx.clearRect(0, 0, w, h);
  }

  clear() {
    if (!this.shown) return;
    this.shown = false;
    this.ctx.clearRect(0, 0, this.w, this.h);
    this.canvas.style.opacity = '0';
    this.stage.style.transform = '';
    this.heart.textContent = '';
  }

  draw(d, onCard) {
    if (!d.active) return this.clear();
    if (!this.w) this.warm();
    this.shown = true;
    const { ctx, w, h } = this;
    const t = d.t, s = Math.min(w, h), rm = this.reduceMotion;
    ctx.clearRect(0, 0, w, h);
    this.canvas.style.opacity = onCard ? '0.42' : '1';

    // A drawn lunge unless the bear's own clip lunges; a short damped shake
    // and tilt from the hit.
    const real = d.kind === 'bear' && d.swipe;
    const hitAt = d.hitAt;
    if (!rm) {
      const zoom = real ? 1 : 1 + (d.kind === 'bear' ? 0.32 : 0.22) * smooth(0, 0.3, t) * (1 - 0.6 * smooth(0.5, 1.4, t));
      const k = hitAt === null ? 0 : t - hitAt;
      const amp = hitAt === null ? 0 : Math.exp(-k * 9);
      const sx = s * 0.018 * amp * Math.sin(k * 71), sy = s * 0.018 * amp * Math.cos(k * 53);
      const tilt = d.kind === 'bear' && hitAt !== null ? 2.4 * Math.exp(-k * 5) * Math.sin(k * 18 + 0.6) : 0;
      // Scale up just enough that the tilted, shaken picture still covers the window.
      const cover = 1 + Math.abs(tilt) * Math.PI / 180 * (w / h + 0.3) + 0.045 * amp;
      this.stage.style.transformOrigin = '50% 42%';
      this.stage.style.transform = `translate(${sx.toFixed(1)}px, ${sy.toFixed(1)}px) rotate(${tilt.toFixed(2)}deg) scale(${(zoom * cover).toFixed(4)})`;
    }

    // Red edges bleed in from the sides after the hit, then pulse with the heart.
    const bleed = hitAt === null ? 0 : smooth(hitAt, hitAt + (rm ? 0.8 : 0.4), t);
    ctx.globalAlpha = bleed * (0.55 + 0.45 * beatPulse(d.beat));
    ctx.drawImage(this.red, 0, 0);
    ctx.globalAlpha = 1;

    if (d.kind === 'bear') {
      // Claw marks along the 3D paw's screen track; the felt bear tears from
      // upper right to lower left.
      let from = [w * 0.92, 0.02 * h], at = [w * 0.5, h * 0.48], tangent = null;
      if (real && d.swipe.from) {
        from = [d.swipe.from[0] * w, d.swipe.from[1] * h];
        at = [d.swipe.at[0] * w, d.swipe.at[1] * h];
        const prev = d.swipe.prev;
        if (prev) tangent = Math.atan2(at[1] - prev[1] * h, at[0] - prev[0] * w);
      }
      if (hitAt !== null) {
        // Drawn live while the tears open, then kept as one picture.
        const settled = t > hitAt + (CLAWS.length - 1) * CLAW_STAGGER + 0.1;
        if (this.clawCache?.hitAt !== hitAt || this.clawCache.plays !== d.plays || !settled) {
          const cc = this.clawCanvas.getContext('2d');
          cc.clearRect(0, 0, w, h);
          drawClawMarks(cc, swipeArc(from, at, tangent), s, t, hitAt);
          this.clawCache = settled ? { hitAt, plays: d.plays } : null;
        }
        ctx.drawImage(this.clawCanvas, 0, 0);
      }
    } else {
      // The crack spreads from the beak's hit on the 3D eagle's peck frame;
      // the second peck widens it.
      if (hitAt === null) return this._heart(d, bleed);
      const r = smooth(hitAt, hitAt + 0.14, t) * 0.85 + smooth(hitAt + 0.32, hitAt + 0.44, t) * 0.15;
      if (r > 0) {
        const rr = Math.hypot(w, h) * r;
        ctx.save();
        ctx.beginPath();
        ctx.arc(this.hit[0], this.hit[1], rr, 0, Math.PI * 2);
        ctx.clip();
        ctx.drawImage(this.crack, 0, 0);
        ctx.restore();
      }
    }

    this._heart(d, bleed);
  }

  _heart(d, bleed) {
    const text = d.bpm ? `your heart: ${d.bpm} bpm` : '';
    if (this.heart.textContent !== text) this.heart.textContent = text;
    this.heart.style.opacity = String(bleed);
  }
}
