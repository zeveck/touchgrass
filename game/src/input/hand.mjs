// input/hand.mjs -- how the stick moves the hand over the field. Pure.
//
// - A gentle push trails it slowly and a full one crosses the field in about
//   a second and a half, on any screen: the speed goes with the field's size.
// - A long stroke picks up: after about half a second one way at full tilt
//   the hand runs up to 40% faster, and turning back loses it. Faster strokes
//   pay up to 20% more (grid.mjs speedFactor), so with a stick, as with a
//   mouse, the whole bonus is for long sure strokes.
// - A little weight: it eases in, and stops almost at once.

export const CROSS_PER_S = 0.62;   // full tilt: this much of the field's short side a second...
export const MIN_PX_S = 280;       // ...but at least this (a phone's field)
export const CURVE = 1.6;          // half a push is a third of the speed
export const RUN_UP = 0.4;         // how much faster a long stroke gets
const RUN_S = 0.55;                // how long it takes to
const EASE_S = 0.05, STOP_S = 0.025;

export class Hand {
  constructor() { this.vx = 0; this.vy = 0; this.run = 0; }

  stop() { this.vx = 0; this.vy = 0; this.run = 0; }

  // One frame: the stick (length 0..1, dead zone already out), the field's
  // short side in CSS px, and slow (0..1, 1 is full speed). Returns the px to
  // move, [dx, dy].
  step(dt, sx, sy, shortSide, slow = 1) {
    const m = Math.min(1, Math.hypot(sx, sy));
    let tx = 0, ty = 0;
    if (m > 0) {
      const v = Math.hypot(this.vx, this.vy);
      const along = v > 1 ? (this.vx * sx + this.vy * sy) / (v * m) : 1;   // 1: same way, -1: turned back
      if (m > 0.9 && along > 0.6 && slow === 1) this.run = Math.min(1, this.run + dt / RUN_S);
      else this.run = along < 0 ? 0 : Math.max(0, this.run - dt / 0.12);
      const speed = Math.max(MIN_PX_S, CROSS_PER_S * shortSide) * m ** CURVE * (1 + RUN_UP * this.run) * slow;
      tx = (sx / m) * speed; ty = (sy / m) * speed;
    } else this.run = 0;
    const k = 1 - Math.exp(-dt / (m > 0 ? EASE_S : STOP_S));
    this.vx += (tx - this.vx) * k;
    this.vy += (ty - this.vy) * k;
    if (m === 0 && Math.hypot(this.vx, this.vy) < 4) { this.vx = 0; this.vy = 0; }
    return [this.vx * dt, this.vy * dt];
  }
}
