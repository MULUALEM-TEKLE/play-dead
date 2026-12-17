// Draws the caught attack from AttackDirector state: lunge and shake on the
// stage canvas (CSS transform only), a paw swipe and torn claw marks or a dive
// and cracked glass, and red edges that pulse at the player's heart rate.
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

function drawPaw(s) {
  const c = new OffscreenCanvas(Math.ceil(s), Math.ceil(s));
  const ctx = c.getContext('2d');
  ctx.translate(s / 2, s / 2);
  // Soft-edged furry pad: radial falloff plus ragged fur tufts.
  const body = ctx.createRadialGradient(0, s * 0.08, s * 0.05, 0, s * 0.08, s * 0.34);
  body.addColorStop(0, 'rgba(46, 28, 16, 0.98)');
  body.addColorStop(0.75, 'rgba(58, 36, 20, 0.9)');
  body.addColorStop(1, 'rgba(58, 36, 20, 0)');
  ctx.fillStyle = body;
  for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.ellipse(0, s * 0.08, s * 0.34, s * 0.3, 0, 0, Math.PI * 2); ctx.fill(); }
  const rand = rng(3);
  ctx.strokeStyle = 'rgba(90, 58, 32, 0.5)';
  ctx.lineWidth = s * 0.006;
  for (let i = 0; i < 140; i++) {
    const a = rand() * Math.PI * 2, r = s * (0.18 + rand() * 0.12);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r, s * 0.08 + Math.sin(a) * r * 0.88);
    ctx.lineTo(Math.cos(a) * (r + s * 0.05), s * 0.08 + Math.sin(a) * (r + s * 0.05) * 0.88);
    ctx.stroke();
  }
  ctx.fillStyle = '#d9cbb2';
  for (let i = 0; i < 4; i++) {
    const a = -Math.PI / 2 + (i - 1.5) * 0.36;
    ctx.save();
    ctx.rotate(a + Math.PI / 2);
    ctx.beginPath();
    ctx.moveTo(-s * 0.017, -s * 0.26); ctx.quadraticCurveTo(0, -s * 0.4, s * 0.014, -s * 0.38);
    ctx.lineTo(s * 0.017, -s * 0.26); ctx.fill();
    ctx.restore();
  }
  return c;
}

function drawWing(s) {
  const c = new OffscreenCanvas(Math.ceil(s * 2), Math.ceil(s));
  const ctx = c.getContext('2d');
  ctx.translate(s, s * 0.55);
  ctx.filter = `blur(${Math.round(s * 0.015)}px)`;
  ctx.fillStyle = '#1f160f';
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(side * s * 0.5, -s * 0.5, side * s * 0.95, -s * 0.2);
    for (let i = 0; i < 6; i++) ctx.lineTo(side * s * (0.9 - i * 0.12), -s * 0.08 + (i % 2) * s * 0.07);
    ctx.quadraticCurveTo(side * s * 0.2, s * 0.25, 0, s * 0.1);
    ctx.fill();
  }
  ctx.fillStyle = '#f2eee5';
  ctx.beginPath(); ctx.ellipse(0, -s * 0.05, s * 0.08, s * 0.1, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#e0a630';
  ctx.beginPath(); ctx.moveTo(-s * 0.03, s * 0.02); ctx.lineTo(s * 0.03, s * 0.02); ctx.lineTo(0, s * 0.11); ctx.fill();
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
    this.paw = drawPaw(s * 0.9);
    this.wing = drawWing(s * 0.8);
    this.ctx.drawImage(this.claws, 0, 0); this.ctx.drawImage(this.crack, 0, 0);
    this.ctx.drawImage(this.red, 0, 0); this.ctx.drawImage(this.paw, 0, 0); this.ctx.drawImage(this.wing, 0, 0);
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
      // Claw marks along the paw's path: the real paw's screen track, or the
      // drawn paw from upper right to lower left.
      let from = [w * 0.9, -0.1 * h], at = [w * 0.1, 1.1 * h], centre = [w / 2, h / 2];
      if (real && d.swipe.from) {
        from = [d.swipe.from[0] * w, d.swipe.from[1] * h];
        at = [d.swipe.at[0] * w, d.swipe.at[1] * h];
        centre = at;
      }
      if (!real) {
        const u = smooth(0.26, 0.46, t);
        const px = w * (0.9 - 0.8 * u), py = h * (-0.1 + 1.2 * u);
        if (u > 0 && t < 0.62) {
          const dx = -0.8 * w, dy = 1.2 * h, len = Math.hypot(dx, dy);
          for (let i = 3; i >= 0; i--) {
            ctx.save();
            ctx.globalAlpha = (i ? 0.2 : 0.95) * (1 - smooth(0.46, 0.62, t));
            ctx.translate(px - dx / len * i * s * 0.07, py - dy / len * i * s * 0.07);
            ctx.rotate(Math.atan2(dy, dx) + Math.PI / 2);
            ctx.drawImage(this.paw, -this.paw.width / 2, -this.paw.height / 2);
            ctx.restore();
          }
        }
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
      // Dive: wings grow toward the lens, then the beak hits the glass.
      const dive = 0.3;
      const u = smooth(0, dive, t);
      if (t < dive + 0.12) {
        const k = 0.25 + 2.6 * u * u;
        ctx.globalAlpha = 0.92 * (1 - smooth(dive, dive + 0.12, t));
        const ww = this.wing.width * k, wh = this.wing.height * k;
        ctx.drawImage(this.wing, this.hit[0] - ww / 2, this.hit[1] - wh * 0.6, ww, wh);
        ctx.globalAlpha = 1;
      }
      const r = smooth(dive, dive + 0.14, t) * 0.85 + smooth(0.62, 0.74, t) * 0.15;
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

    const text = d.bpm ? `your heart: ${d.bpm} bpm` : '';
    if (this.heart.textContent !== text) this.heart.textContent = text;
    this.heart.style.opacity = String(bleed);
  }
}
