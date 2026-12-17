// The "Show me" mirror. Live camera frames (320×180 RGBA from the main
// process) are only drawn: never stored, logged, captured or sent on.
// Without live frames (simulated play, tests, captures) it draws a placeholder.
export class Mirror {
  constructor(canvases) {
    this.canvases = canvases;
    this.image = new ImageData(320, 180);
    this.live = false;
  }

  frame({ width, height, data }) {
    if (width !== 320 || height !== 180) return;
    this.image.data.set(data);
    this.live = true;
    for (const c of this.canvases) if (c.offsetParent) c.getContext('2d').putImageData(this.image, 0, 0);
  }

  stop() {
    this.live = false;
    this.image.data.fill(0);
  }

  // A drawn sitter, so captures show the box without anyone's picture.
  placeholder(t = 0) {
    if (this.live) return;
    for (const c of this.canvases) {
      if (!c.offsetParent) continue;
      const ctx = c.getContext('2d');
      const g = ctx.createLinearGradient(0, 0, 0, 180);
      g.addColorStop(0, '#cdbfa6');
      g.addColorStop(1, '#a8977d');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 320, 180);
      const sway = Math.sin(t * 1.3) * 1.5;
      ctx.fillStyle = '#5d6f6a';
      ctx.beginPath();
      ctx.moveTo(78, 180);
      ctx.bezierCurveTo(82, 136, 110, 118, 160 + sway, 118);
      ctx.bezierCurveTo(210, 118, 238, 136, 242, 180);
      ctx.fill();
      ctx.fillStyle = '#d7b393';
      ctx.fillRect(149 + sway, 92, 22, 30);
      ctx.beginPath();
      ctx.ellipse(160 + sway, 64, 26, 33, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#4a3627';
      ctx.beginPath();
      ctx.ellipse(160 + sway, 44, 28, 17, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(34, 27, 23, 0.55)';
      ctx.font = '600 11px -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.save();
      ctx.scale(-1, 1); // the canvas is mirrored on screen; keep this label readable
      ctx.fillText('placeholder: no camera', -160, 172);
      ctx.restore();
    }
  }
}
