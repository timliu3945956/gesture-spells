// Dataset collection: records normalized feature vectors (and raw landmarks)
// with a label, persists them locally, and exports JSON for train.py.

const STORAGE_KEY = "gesture-spells-samples-v1";

export class Collector {
  constructor() {
    this.samples = [];
    this.recording = null; // { label, endAt }
    this.countdownUntil = 0;
    this.pendingLabel = null;
    this.pendingDuration = 0;
    this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) this.samples = JSON.parse(raw);
    } catch { /* storage unavailable: keep in memory only */ }
  }

  save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.samples));
    } catch { /* quota exceeded or unavailable: export JSON to keep data */ }
  }

  start(label, durationMs, now, countdownMs = 2000) {
    this.pendingLabel = label.trim() || "unlabeled";
    this.pendingDuration = durationMs;
    this.countdownUntil = now + countdownMs;
  }

  /** Returns a status string for the UI, or null when idle. */
  tick(now) {
    if (this.pendingLabel && now >= this.countdownUntil) {
      this.recording = { label: this.pendingLabel, endAt: now + this.pendingDuration };
      this.pendingLabel = null;
    }
    if (this.pendingLabel) return `Get ready: ${Math.ceil((this.countdownUntil - now) / 1000)}…`;
    if (this.recording) {
      if (now >= this.recording.endAt) {
        const lbl = this.recording.label;
        this.recording = null;
        this.save();
        return `Done recording "${lbl}"`;
      }
      return `● Recording "${this.recording.label}"`;
    }
    return null;
  }

  get isBusy() {
    return !!(this.pendingLabel || this.recording);
  }

  addFrame(features, landmarks, handLabel, aspect) {
    if (!this.recording) return;
    this.samples.push({
      label: this.recording.label,
      features: Array.from(features, (v) => +v.toFixed(5)),
      raw: landmarks.map((p) => [+p.x.toFixed(5), +p.y.toFixed(5), +p.z.toFixed(5)]),
      hand: handLabel,
      aspect: +aspect.toFixed(4),
      t: Date.now(),
    });
  }

  counts() {
    const c = {};
    for (const s of this.samples) c[s.label] = (c[s.label] || 0) + 1;
    return c;
  }

  removeLabel(label) {
    this.samples = this.samples.filter((s) => s.label !== label);
    this.save();
  }

  clear() {
    this.samples = [];
    this.save();
  }

  exportJSON() {
    const data = {
      format: "gesture-spells",
      version: 1,
      featureSize: 63,
      createdAt: new Date().toISOString(),
      samples: this.samples,
    };
    const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `gestures-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async importFiles(files) {
    for (const file of files) {
      const data = JSON.parse(await file.text());
      if (Array.isArray(data.samples)) this.samples.push(...data.samples);
    }
    this.save();
  }
}
