// Canvas particle effects. All coordinates are canvas pixels.

const rand = (a, b) => a + Math.random() * (b - a);

class Particle {
  constructor(x, y, vx, vy, life, size, color, gravity = 0) {
    Object.assign(this, { x, y, vx, vy, life, maxLife: life, size, color, gravity });
  }
  update(dt) {
    this.vy += this.gravity * dt;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.life -= dt;
    return this.life > 0;
  }
  draw(ctx) {
    const a = Math.max(0, this.life / this.maxLife);
    ctx.globalAlpha = a;
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.arc(this.x, this.y, this.size * (0.4 + 0.6 * a), 0, Math.PI * 2);
    ctx.fill();
  }
}

class Burst {
  constructor(particles) { this.particles = particles; }
  update(dt) {
    this.particles = this.particles.filter((p) => p.update(dt));
    return this.particles.length > 0;
  }
  draw(ctx) {
    ctx.globalCompositeOperation = "lighter";
    for (const p of this.particles) p.draw(ctx);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }
}

class Ring {
  constructor(x, y, { color = "#5ce1ff", maxR = 220, life = 0.8, width = 8, rings = 3 } = {}) {
    Object.assign(this, { x, y, color, maxR, life, maxLife: life, width, rings });
  }
  update(dt) { this.life -= dt; return this.life > 0; }
  draw(ctx) {
    const t = 1 - this.life / this.maxLife;
    ctx.save();
    ctx.strokeStyle = this.color;
    ctx.shadowColor = this.color;
    ctx.shadowBlur = 25;
    for (let i = 0; i < this.rings; i++) {
      const tt = Math.max(0, t - i * 0.15);
      if (tt <= 0) continue;
      ctx.globalAlpha = Math.max(0, 1 - tt);
      ctx.lineWidth = this.width * (1 - tt) + 1;
      ctx.beginPath();
      // hexagonal shield
      const r = this.maxR * tt;
      for (let k = 0; k <= 6; k++) {
        const ang = (Math.PI / 3) * k + Math.PI / 6;
        const px = this.x + r * Math.cos(ang);
        const py = this.y + r * Math.sin(ang);
        k === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

class Lightning {
  constructor(x, y, h, w) {
    this.life = 0.5; this.maxLife = 0.5;
    this.bolts = Array.from({ length: 3 }, () => this.makeBolt(rand(0, w), 0, x, y));
  }
  makeBolt(x0, y0, x1, y1) {
    const pts = [[x0, y0]];
    const steps = 14;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      pts.push([x0 + (x1 - x0) * t + rand(-30, 30), y0 + (y1 - y0) * t + rand(-10, 10)]);
    }
    pts.push([x1, y1]);
    return pts;
  }
  update(dt) { this.life -= dt; return this.life > 0; }
  draw(ctx) {
    if (Math.random() < 0.25) return; // flicker
    ctx.save();
    ctx.globalAlpha = this.life / this.maxLife;
    ctx.strokeStyle = "#dff4ff";
    ctx.shadowColor = "#7cc8ff";
    ctx.shadowBlur = 30;
    ctx.lineWidth = 4;
    for (const bolt of this.bolts) {
      ctx.beginPath();
      bolt.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }
    ctx.restore();
  }
}

class Portal {
  constructor(x, y, r) {
    Object.assign(this, { x, y, r, life: 2.0, maxLife: 2.0, angle: 0 });
  }
  update(dt) { this.life -= dt; this.angle += dt * 4; return this.life > 0; }
  draw(ctx) {
    const t = this.life / this.maxLife;
    const grow = Math.min(1, (1 - t) * 5);
    ctx.save();
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);
    ctx.globalAlpha = Math.min(1, t * 2);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, this.r * grow);
    g.addColorStop(0, "rgba(20,0,40,0.9)");
    g.addColorStop(0.7, "rgba(124,92,255,0.6)");
    g.addColorStop(1, "rgba(255,120,255,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, this.r * grow, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#c9a6ff";
    ctx.shadowColor = "#a77bff";
    ctx.shadowBlur = 25;
    ctx.lineWidth = 4;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(0, 0, this.r * grow * 0.95, i * Math.PI / 2, i * Math.PI / 2 + 1.0);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export class EffectsLayer {
  constructor(canvas, gifLayer, banner) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.gifLayer = gifLayer;
    this.banner = banner;
    this.effects = [];
    this.bannerTimer = null;
  }

  // --- spell effects ------------------------------------------------------
  fireball(x, y) {
    const ps = [];
    const colors = ["#ffdd55", "#ff9a1f", "#ff4d1f", "#ffffff"];
    for (let i = 0; i < 160; i++) {
      const a = rand(0, Math.PI * 2), s = rand(60, 520);
      ps.push(new Particle(x, y, Math.cos(a) * s, Math.sin(a) * s - 80, rand(0.4, 1.1),
        rand(4, 14), colors[i % colors.length], -120));
    }
    this.effects.push(new Burst(ps));
  }

  meteor(x, y) {
    this.fireball(x, y);
    this.effects.push(new Ring(x, y, { color: "#ff7a2f", maxR: 380, life: 1.0, rings: 2 }));
    setTimeout(() => this.fireball(x + rand(-120, 120), y + rand(-80, 80)), 150);
    setTimeout(() => this.fireball(x + rand(-120, 120), y + rand(-80, 80)), 300);
  }

  lightning(x, y) {
    this.effects.push(new Lightning(x, y, this.canvas.height, this.canvas.width));
    const ps = [];
    for (let i = 0; i < 50; i++) {
      const a = rand(0, Math.PI * 2), s = rand(100, 400);
      ps.push(new Particle(x, y, Math.cos(a) * s, Math.sin(a) * s, rand(0.2, 0.5), rand(2, 5), "#bfe6ff"));
    }
    this.effects.push(new Burst(ps));
  }

  shield(x, y) {
    this.effects.push(new Ring(x, y, { color: "#5ce1ff", maxR: Math.min(this.canvas.width, this.canvas.height) * 0.35 }));
  }

  confetti(x, y) {
    const colors = ["#ff5c7a", "#ffd25c", "#5cff9d", "#5cc8ff", "#c45cff"];
    const ps = [];
    for (let i = 0; i < 120; i++) {
      const a = rand(-Math.PI, 0), s = rand(200, 600);
      ps.push(new Particle(x, y, Math.cos(a) * s, Math.sin(a) * s, rand(0.8, 1.6), rand(3, 7),
        colors[i % colors.length], 700));
    }
    this.effects.push(new Burst(ps));
  }

  portal(x, y, r) {
    this.effects.push(new Portal(x, y, Math.max(60, r)));
  }

  gif(x, y, src, durationMs = 1500, sizePx = 240) {
    const img = document.createElement("img");
    img.src = src;
    img.style.width = `${sizePx}px`;
    // gif layer is CSS-sized; convert from canvas pixels
    const scale = this.gifLayer.clientWidth / this.canvas.width;
    img.style.left = `${x * scale}px`;
    img.style.top = `${y * scale}px`;
    this.gifLayer.appendChild(img);
    setTimeout(() => img.remove(), durationMs);
  }

  cast(spell, x, y) {
    if (spell.effect === "gif") this.gif(x, y, spell.gif);
    else if (typeof this[spell.effect] === "function") this[spell.effect](x, y);
    this.showBanner(spell.name);
  }

  showBanner(text) {
    this.banner.textContent = text;
    this.banner.classList.add("show");
    clearTimeout(this.bannerTimer);
    this.bannerTimer = setTimeout(() => this.banner.classList.remove("show"), 1200);
  }

  // --- frame loop ---------------------------------------------------------
  update(dt) {
    this.effects = this.effects.filter((e) => e.update(dt));
  }

  draw() {
    for (const e of this.effects) e.draw(this.ctx);
  }
}

// ---------------------------------------------------------------------------
// Air-drawing: pinch thumb + index to draw a glowing trail. As soon as the
// most recent part of the stroke closes a roughly circular loop, a portal
// opens (no need to release the pinch).
//
// Smoothing happens in three layers:
//   1. One Euro filter on the pen position: heavy smoothing when moving
//      slowly (kills landmark jitter), light smoothing when moving fast
//      (stays responsive)
//   2. resampling: points closer than MIN_SEGMENT_PX are skipped
//   3. rendering with quadratic curves through segment midpoints instead
//      of straight line segments
// ---------------------------------------------------------------------------

export const DRAW_TUNING = {
  minCutoff: 1.0,       // Hz. Lower = smoother at slow speeds, more lag
  beta: 0.02,           // higher = less lag on fast strokes
  minSegmentPx: 6,      // resampling distance
  maxStrokePoints: 400, // keep long strokes bounded
  fadeSeconds: 0.6,
};

class LowPass {
  constructor() { this.y = null; }
  filter(x, a) { this.y = this.y === null ? x : a * x + (1 - a) * this.y; return this.y; }
}

const smoothingAlpha = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

/** One Euro filter (Casiez et al., CHI 2012) for a single scalar signal. */
export class OneEuroFilter {
  constructor(minCutoff = 1.0, beta = 0.02, dCutoff = 1.0) {
    Object.assign(this, { minCutoff, beta, dCutoff });
    this.reset();
  }
  reset() {
    this.x = new LowPass();
    this.dx = new LowPass();
    this.lastT = null;
    this.lastRaw = null;
  }
  filter(value, tSeconds) {
    if (this.lastT === null) {
      this.lastT = tSeconds;
      this.lastRaw = value;
      this.dx.filter(0, 1);
      return this.x.filter(value, 1);
    }
    const dt = Math.max(1e-3, tSeconds - this.lastT);
    const rawSpeed = (value - this.lastRaw) / dt;
    this.lastT = tSeconds;
    this.lastRaw = value;
    const speed = this.dx.filter(rawSpeed, smoothingAlpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(speed);
    return this.x.filter(value, smoothingAlpha(cutoff, dt));
  }
}

export class AirDraw {
  constructor(tuning = DRAW_TUNING) {
    this.tuning = tuning;
    this.fx = new OneEuroFilter(tuning.minCutoff, tuning.beta);
    this.fy = new OneEuroFilter(tuning.minCutoff, tuning.beta);
    this.stroke = [];
    this.fading = []; // { pts, life }
    this.drawing = false;
  }

  endStroke() {
    if (this.stroke.length > 2) this.fading.push({ pts: this.stroke, life: this.tuning.fadeSeconds });
    this.stroke = [];
    this.fx.reset();
    this.fy.reset();
  }

  /**
   * pinching: boolean, point: raw pen position in canvas px, tSeconds: frame time.
   * Returns { shape, x, y, r } when a circle is recognized.
   */
  update(pinching, point, dt, tSeconds) {
    this.fading = this.fading.filter((f) => (f.life -= dt) > 0);

    if (!(pinching && point)) {
      if (this.drawing) { this.drawing = false; this.endStroke(); }
      return null;
    }

    this.drawing = true;
    const p = { x: this.fx.filter(point.x, tSeconds), y: this.fy.filter(point.y, tSeconds) };
    const last = this.stroke[this.stroke.length - 1];
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < this.tuning.minSegmentPx) return null;
    this.stroke.push(p);
    if (this.stroke.length > this.tuning.maxStrokePoints) this.stroke.shift();

    const hit = detectRecentLoop(this.stroke);
    if (hit) {
      // keep the pen where it is: the next loop starts a fresh stroke
      const pen = this.stroke[this.stroke.length - 1];
      this.fading.push({ pts: this.stroke, life: this.tuning.fadeSeconds });
      this.stroke = [pen];
    }
    return hit;
  }

  draw(ctx) {
    drawSmoothPath(ctx, this.stroke, 1);
    for (const f of this.fading) drawSmoothPath(ctx, f.pts, f.life / this.tuning.fadeSeconds);
  }
}

/** Quadratic curves through segment midpoints give a smooth, rounded line. */
function drawSmoothPath(ctx, pts, alpha) {
  if (pts.length < 2) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = "#e7d9ff";
  ctx.shadowColor = "#a77bff";
  ctx.shadowBlur = 20;
  ctx.lineWidth = 6;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  const end = pts[pts.length - 1];
  ctx.lineTo(end.x, end.y);
  ctx.stroke();
  ctx.restore();
}

/**
 * Look for a circle in the most recent part of the stroke, so drawing loop
 * after loop (or a messy lead-in) still triggers as soon as one loop closes.
 */
export function detectRecentLoop(pts, minPoints = 14) {
  const n = pts.length;
  for (let start = n - minPoints; start >= 0; start -= 2) {
    const hit = detectCircle(pts.slice(start));
    if (hit) return hit;
  }
  return null;
}

export function detectCircle(pts) {
  if (pts.length < 12) return null;
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p.x; cy += p.y; }
  cx /= pts.length; cy /= pts.length;
  const radii = pts.map((p) => Math.hypot(p.x - cx, p.y - cy));
  const mean = radii.reduce((a, b) => a + b, 0) / radii.length;
  if (mean < 40) return null;
  const std = Math.sqrt(radii.reduce((a, r) => a + (r - mean) ** 2, 0) / radii.length);
  const gap = Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y);
  // total angle swept around the centroid
  let swept = 0;
  for (let i = 1; i < pts.length; i++) {
    let d = Math.atan2(pts[i].y - cy, pts[i].x - cx) - Math.atan2(pts[i - 1].y - cy, pts[i - 1].x - cx);
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    swept += d;
  }
  const isCircle = std / mean < 0.28 && gap < mean * 0.8 && Math.abs(swept) > Math.PI * 1.75;
  return isCircle ? { shape: "circle", x: cx, y: cy, r: mean } : null;
}
