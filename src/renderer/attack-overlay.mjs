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

// One torn strip: dark gap, ragged pale paper rim on both sides.
function tornStrip(ctx, x0, y0, x1, y1, width, rand) {
  const n = 64, dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy);
  const nx = -dy / len, ny = dx / len;
  const side = (sign, inset) => {
    const pts = [];
    for (let i = 0; i <= n; i++) {
      const u = i / n;
      const taper = Math.sin(Math.PI * Math.min(1, u * 1.15)) ** 0.7;
      const w = (width * taper * (0.75 + 0.5 * rand()) - inset) * sign;
      pts.push([x0 + dx * u + nx * w, y0 + dy * u + ny * w]);
    }
    return pts;
  };
  const shape = (inset) => {
    const a = side(1, inset), b = side(-1, inset).reverse();
    ctx.beginPath();
    [...a, ...b].forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  };
  // Torn rim: paper fibres catch the light and lift off the screen.
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = width * 0.6;
  ctx.shadowOffsetY = width * 0.15;
  ctx.fillStyle = 'rgba(244, 236, 220, 0.94)';
  shape(-width * 0.22);
  ctx.fill();
  ctx.restore();
  // The gap behind the screen: deep shade, not flesh.
  const g = ctx.createLinearGradient(x0 + nx * width, y0 + ny * width, x0 - nx * width, y0 - ny * width);
  g.addColorStop(0, '#120d0c');
  g.addColorStop(0.5, '#2a1714');
  g.addColorStop(1, '#0c0807');
  ctx.fillStyle = g;
  shape(width * 0.08);
  ctx.fill();
  // Curled flap shadow along one edge.
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = Math.max(1, width * 0.08);
  ctx.stroke();
}

// Three claw tears along +x, centred; drawn rotated onto the paw's path.
function drawClaws(len, s) {
  const hgt = s * 0.5;
  const c = new OffscreenCanvas(Math.ceil(len), Math.ceil(hgt));
  const ctx = c.getContext('2d');
  const rand = rng(7);
  for (let i = 0; i < 3; i++) {
    const off = (i - 1) * s * 0.11;
    tornStrip(ctx, len * 0.06, hgt / 2 + off * 1.15, len * 0.94, hgt / 2 + off, s * (0.026 + 0.006 * i), rand);
  }
  return c;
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
    this.claws = drawClaws(Math.hypot(w, h), s);
    this.crack = drawCrack(w, h, ...this.hit);
    this.red = drawRed(w, h);
    this.ctx.drawImage(this.claws, 0, 0); this.ctx.drawImage(this.crack, 0, 0);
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
      let from = [w * 0.9, -0.1 * h], at = [w * 0.1, 1.1 * h], centre = [w / 2, h / 2];
      if (real && d.swipe.from) {
        from = [d.swipe.from[0] * w, d.swipe.from[1] * h];
        at = [d.swipe.at[0] * w, d.swipe.at[1] * h];
        centre = at;
      }
      if (hitAt !== null) {
        // Half the tear opens on the hit frame, behind the paw; the rest follows it.
        const L = this.claws.width, H = this.claws.height;
        const open = 0.5 + 0.5 * smooth(hitAt, hitAt + 0.08, t);
        ctx.save();
        ctx.translate(centre[0], centre[1]);
        ctx.rotate(Math.atan2(at[1] - from[1], at[0] - from[0]));
        ctx.beginPath();
        ctx.rect(-L / 2, -H / 2, L * open, H);
        ctx.clip();
        ctx.drawImage(this.claws, -L / 2, -H / 2);
        ctx.restore();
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
