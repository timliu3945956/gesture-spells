import { fingerStates } from "./features.js";

/**
 * All classifiers expose: async predict({ landmarks, features, aspect })
 *   -> { label: string, confidence: number }
 */

// ---------------------------------------------------------------------------
// 1. Rule-based baseline: finger-extension heuristics. No training needed.
// ---------------------------------------------------------------------------
export class RuleClassifier {
  name = "rules";
  ready = true;
  labels = ["open_palm", "fist", "peace", "point", "rock", "thumbs_up", "none"];

  async predict({ landmarks, aspect }) {
    const s = fingerStates(landmarks, aspect);
    const four = [s.index, s.middle, s.ring, s.pinky].map((b) => (b ? 1 : 0)).join("");
    let label = "none";
    if (four === "1111") label = "open_palm";
    else if (four === "0000") label = s.thumb ? "thumbs_up" : "fist";
    else if (four === "1100") label = "peace";
    else if (four === "1000") label = "point";
    else if (four === "1001") label = "rock";
    return { label, confidence: label === "none" ? 0 : 0.9 };
  }
}

// ---------------------------------------------------------------------------
// 2. k-NN over your recorded samples. "Trains" instantly in the browser.
// ---------------------------------------------------------------------------
export class KnnClassifier {
  name = "knn";

  constructor(k = 7) {
    this.k = k;
    this.samples = [];
  }

  setSamples(samples) {
    this.samples = samples.map((s) => ({ label: s.label, f: Float32Array.from(s.features) }));
  }

  get labels() {
    return [...new Set(this.samples.map((s) => s.label))];
  }

  get ready() {
    return this.labels.length >= 2;
  }

  async predict({ features }) {
    if (!this.ready) return { label: "none", confidence: 0 };
    const dists = this.samples.map((s) => {
      let d = 0;
      for (let i = 0; i < features.length; i++) {
        const diff = features[i] - s.f[i];
        d += diff * diff;
      }
      return { d, label: s.label };
    });
    dists.sort((a, b) => a.d - b.d);
    const top = dists.slice(0, Math.min(this.k, dists.length));
    const votes = {};
    for (const t of top) votes[t.label] = (votes[t.label] || 0) + 1;
    let best = "none", bestVotes = 0;
    for (const [lbl, v] of Object.entries(votes)) if (v > bestVotes) { best = lbl; bestVotes = v; }
    return { label: best, confidence: bestVotes / top.length };
  }
}

// ---------------------------------------------------------------------------
// 3. Trained PyTorch MLP exported to ONNX, run with ONNX Runtime Web.
// ---------------------------------------------------------------------------
export class OnnxClassifier {
  name = "onnx";
  ready = false;
  labels = [];

  static async load(modelUrl = "model/gesture.onnx", labelsUrl = "model/labels.json") {
    const clf = new OnnxClassifier();
    if (typeof ort === "undefined") throw new Error("ONNX Runtime Web failed to load");
    const res = await fetch(labelsUrl, { cache: "no-store" });
    if (!res.ok) throw new Error("No trained model found (model/labels.json missing)");
    const meta = await res.json();
    clf.labels = meta.labels;
    clf.threshold = meta.threshold ?? 0.7;
    ort.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/";
    clf.session = await ort.InferenceSession.create(modelUrl, { executionProviders: ["wasm"] });
    clf.inputName = clf.session.inputNames[0];
    clf.outputName = clf.session.outputNames[0];
    clf.ready = true;
    return clf;
  }

  async predict({ features }) {
    const input = new ort.Tensor("float32", features, [1, features.length]);
    const out = await this.session.run({ [this.inputName]: input });
    const logits = out[this.outputName].data;
    // softmax
    let max = -Infinity;
    for (const v of logits) max = Math.max(max, v);
    let sum = 0;
    const exps = Array.from(logits, (v) => { const e = Math.exp(v - max); sum += e; return e; });
    let best = 0;
    for (let i = 1; i < exps.length; i++) if (exps[i] > exps[best]) best = i;
    const confidence = exps[best] / sum;
    const label = confidence >= this.threshold ? this.labels[best] : "none";
    return { label, confidence };
  }
}
