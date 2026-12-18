// Two-hand blur box: pinch with both hands to stretch a rectangle between
// the two pinch points. Everything inside the rectangle is blurred (or
// pixelated). Release both pinches to lock the box in place; pinch your two
// hands close together (a tiny box) to clear it.

import { OneEuroFilter } from "./effects.js";

export const BLUR_TUNING = {
  blurPx: 18,       // blur strength
  pixelSize: 18,    // block size for pixelate mode
  minSizePx: 50,    // releasing a box smaller than this clears it
  minCutoff: 1.0,   // corner smoothing (see DRAW_TUNING in effects.js)
  beta: 0.02,
};

const supportsCanvasFilter = (ctx) => typeof ctx.filter === "string";

export class BlurBox {
  constructor(tuning = BLUR_TUNING) {
    this.t = tuning;
    this.filters = [0, 1, 2, 3].map(() => new OneEuroFilter(tuning.minCutoff, tuning.beta));
    this.rect = null;     // { x, y, w, h } in canvas px
    this.active = false;  // currently being stretched
    this.mode = "blur";   // "blur" | "pixelate"
    this.small = document.createElement("canvas");
  }

  /** points: [p1, p2] pinch positions in canvas px while both hands pinch, else null. */
  update(points, tSeconds) {
    if (points) {
      if (!this.active) this.filters.forEach((f) => f.reset());
      this.active = true;
      const [a, b] = points;
      // sorting by position makes the box independent of which hand is which
      const raw = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
      const [x0, y0, x1, y1] = raw.map((v, i) => this.filters[i].filter(v, tSeconds));
      this.rect = { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
      return null;
    }
    if (this.active) {
      this.active = false;
      const r = this.rect;
      if (r && (r.w < this.t.minSizePx || r.h < this.t.minSizePx)) {
        this.rect = null;
        return "cleared";
      }
      return "locked";
    }
    return null;
  }

  clear() {
    this.rect = null;
    this.active = false;
  }

  draw(ctx, video) {
    const r = this.rect;
    if (!r || r.w < 2 || r.h < 2 || video.readyState < 2) return;
    const W = ctx.canvas.width, H = ctx.canvas.height;

    // The video is shown mirrored, so map the box back into video pixels.
    const vx = W - (r.x + r.w);

    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.translate(W, 0);
    ctx.scale(-1, 1);

    if (this.mode === "blur" && supportsCanvasFilter(ctx)) {
      // Only blur the region (plus a margin so edges stay soft), not the whole frame.
      const m = this.t.blurPx * 2;
      const sx = Math.max(0, vx - m), sy = Math.max(0, r.y - m);
      const sw = Math.min(W, vx + r.w + m) - sx, sh = Math.min(H, r.y + r.h + m) - sy;
      ctx.filter = `blur(${this.t.blurPx}px)`;
      ctx.drawImage(video, sx, sy, sw, sh, sx, sy, sw, sh);
      ctx.filter = "none";
    } else {
      // Pixelate: shrink the region, then scale it back up without smoothing.
      const cols = Math.max(1, Math.ceil(r.w / this.t.pixelSize));
      const rows = Math.max(1, Math.ceil(r.h / this.t.pixelSize));
      this.small.width = cols;
      this.small.height = rows;
      const sctx = this.small.getContext("2d");
      sctx.drawImage(video, vx, r.y, r.w, r.h, 0, 0, cols, rows);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(this.small, 0, 0, cols, rows, vx, r.y, r.w, r.h);
      ctx.imageSmoothingEnabled = true;
    }
    ctx.restore();

    this.drawFrame(ctx, r);
  }

  drawFrame(ctx, r) {
    ctx.save();
    ctx.strokeStyle = this.active ? "#5ce1ff" : "rgba(231,217,255,0.8)";
    ctx.shadowColor = this.active ? "#5ce1ff" : "#a77bff";
    ctx.shadowBlur = this.active ? 18 : 10;
    ctx.lineWidth = this.active ? 3 : 2;
    if (this.active) ctx.setLineDash([10, 8]);
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    // corner brackets
    ctx.setLineDash([]);
    ctx.lineWidth = 5;
    const c = Math.min(28, r.w / 3, r.h / 3);
    const corners = [
      [r.x, r.y, 1, 1], [r.x + r.w, r.y, -1, 1],
      [r.x, r.y + r.h, 1, -1], [r.x + r.w, r.y + r.h, -1, -1],
    ];
    for (const [x, y, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(x + dx * c, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * c);
      ctx.stroke();
    }
    ctx.restore();
  }
}
