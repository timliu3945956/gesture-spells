// Spell definitions: a spell fires when its sequence of hand signs is
// performed in order within `windowMs`. Edit freely; labels must match
// your classifier's labels (rules baseline: open_palm, fist, peace, point,
// rock, thumbs_up).
//
// `effect` names map to functions in effects.js. To use a GIF instead,
// set effect: "gif" and gif: "assets/your-file.gif".

export const SPELLS = [
  { name: "Fireball",  sequence: ["fist", "open_palm"],          effect: "fireball" },
  { name: "Lightning", sequence: ["point", "peace"],             effect: "lightning" },
  { name: "Shield",    sequence: ["rock", "open_palm"],          effect: "shield" },
  { name: "Meteor",    sequence: ["peace", "fist", "open_palm"], effect: "meteor" },
  { name: "Nice!",     sequence: ["thumbs_up"],                  effect: "confetti" },
  // { name: "Custom GIF", sequence: ["rock", "fist"], effect: "gif", gif: "assets/example.gif" },
];

/**
 * Turns a noisy per-frame label stream into committed signs and spells.
 *  - a sign is "committed" after it is the top prediction for `stableFrames`
 *    consecutive frames (debouncing)
 *  - repeated frames of the same sign do not re-commit until the label changes
 *  - signs older than `windowMs` drop out of the sequence buffer
 *  - longer spells are matched first, so ["peace","fist","open_palm"] beats
 *    ["fist","open_palm"]
 */
export class SpellEngine {
  constructor({ spells = SPELLS, stableFrames = 5, windowMs = 2500, cooldownMs = 1000 } = {}) {
    this.spells = [...spells].sort((a, b) => b.sequence.length - a.sequence.length);
    this.stableFrames = stableFrames;
    this.windowMs = windowMs;
    this.cooldownMs = cooldownMs;
    this.reset();
  }

  reset() {
    this.candidate = null;
    this.count = 0;
    this.lastCommitted = null;
    this.buffer = [];
    this.cooldownUntil = 0;
  }

  /** Returns the spell that fired this frame, or null. */
  update(label, now) {
    this.buffer = this.buffer.filter((e) => now - e.t <= this.windowMs);

    if (label === this.candidate) this.count++;
    else { this.candidate = label; this.count = 1; }

    if (this.count !== this.stableFrames || label === this.lastCommitted) return null;
    this.lastCommitted = label;
    if (label === "none") return null;

    this.buffer.push({ label, t: now });
    if (now < this.cooldownUntil) return null;

    const labels = this.buffer.map((e) => e.label);
    for (const spell of this.spells) {
      const n = spell.sequence.length;
      if (labels.length < n) continue;
      const tail = labels.slice(-n);
      if (tail.every((l, i) => l === spell.sequence[i])) {
        this.buffer = [];
        this.cooldownUntil = now + this.cooldownMs;
        return spell;
      }
    }
    return null;
  }

  get sequence() {
    return this.buffer.map((e) => e.label);
  }
}
