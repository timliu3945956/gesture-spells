import {
  FilesetResolver,
  HandLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

import { toFeatures, palmCenter, isPinching, pinchPoint, HAND_CONNECTIONS } from "./features.js";
import { RuleClassifier, KnnClassifier, OnnxClassifier } from "./classifiers.js";
import { SpellEngine, SPELLS } from "./spells.js";
import { EffectsLayer, AirDraw } from "./effects.js";
import { Collector } from "./collect.js";
import { BlurBox } from "./blurbox.js";

const MP_VERSION = "0.10.14";
const HAND_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const video = $("video");
const canvas = $("overlay");
const ctx = canvas.getContext("2d");
const stage = $("stage");

const hud = {
  sign: $("hud-sign"), conf: $("hud-conf"), seq: $("hud-seq"), fps: $("hud-fps"), ms: $("hud-ms"),
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
let landmarker = null;
let mode = "play";
let lastVideoTime = -1;
let lastFrameTime = performance.now();
let fpsSmoothed = 0;
let busy = false;
let lastHands = [];
let pinchMemory = {};   // per-hand pinch state (for hysteresis), keyed by handedness
let drawHoldFrames = 0; // frames the single-hand pinch has been held

const effects = new EffectsLayer(canvas, $("gif-layer"), $("banner"));
const airDraw = new AirDraw();
const spells = new SpellEngine();
const collector = new Collector();
const blurBox = new BlurBox();
const DRAW_START_FRAMES = 4; // short delay so starting a two-hand box doesn't leave a doodle

const classifiers = {
  rules: new RuleClassifier(),
  knn: new KnnClassifier(),
  onnx: null,
};
let activeClf = classifiers.rules;

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------
async function initLandmarker() {
  const vision = await FilesetResolver.forVisionTasks(
    `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`
  );
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: HAND_MODEL_URL, delegate },
    runningMode: "VIDEO",
    numHands: 2,
    minHandDetectionConfidence: 0.6,
    minTrackingConfidence: 0.5,
  });
  try {
    return await HandLandmarker.createFromOptions(vision, opts("GPU"));
  } catch {
    return await HandLandmarker.createFromOptions(vision, opts("CPU"));
  }
}

async function startCamera() {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
    audio: false,
  });
  video.srcObject = stream;
  await new Promise((r) => (video.onloadedmetadata = r));
  await video.play();
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  stage.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
}

async function loadOnnx() {
  const status = $("clf-status");
  try {
    classifiers.onnx = await OnnxClassifier.load();
    status.textContent = `Trained model loaded: ${classifiers.onnx.labels.join(", ")}`;
  } catch (e) {
    classifiers.onnx = null;
    status.textContent = "";
    console.info("[gesture-spells] ONNX model not loaded:", e.message);
  }
}

$("start-btn").addEventListener("click", async () => {
  $("start-btn").style.display = "none";
  $("loading").style.display = "block";
  try {
    [landmarker] = await Promise.all([initLandmarker(), startCamera(), loadOnnx()]);
    $("loading").style.display = "none";
    requestAnimationFrame(loop);
  } catch (e) {
    $("loading").textContent = `Could not start: ${e.message}. Camera access needs HTTPS or localhost.`;
    console.error(e);
  }
});

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------
document.querySelectorAll(".tab").forEach((tab) =>
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t === tab));
    mode = tab.dataset.mode;
    $("mode-play").classList.toggle("hidden", mode !== "play");
    $("mode-collect").classList.toggle("hidden", mode !== "collect");
    if (mode === "play") refreshKnn();
  })
);

$("clf-select").addEventListener("change", (e) => selectClassifier(e.target.value));

function selectClassifier(name) {
  const status = $("clf-status");
  if (name === "onnx" && !classifiers.onnx) {
    status.textContent = "No trained model yet. Run training/train.py, then reload. Using rules for now.";
    activeClf = classifiers.rules;
  } else if (name === "knn") {
    refreshKnn();
    activeClf = classifiers.knn;
    status.textContent = classifiers.knn.ready
      ? `k-NN over ${classifiers.knn.samples.length} samples (${classifiers.knn.labels.join(", ")})`
      : "Record at least 2 gesture labels in Collect mode first.";
  } else {
    activeClf = classifiers[name] || classifiers.rules;
    status.textContent = name === "onnx" ? `Trained model: ${classifiers.onnx.labels.join(", ")}` : "";
  }
  spells.reset();
}

function refreshKnn() {
  classifiers.knn.setSamples(collector.samples);
}

function renderSpellList() {
  $("spell-list").innerHTML = SPELLS.map(
    (s) => `<li><span>${s.name}</span><code>${s.sequence.join(" → ")}</code></li>`
  ).join("");
}

function renderCounts() {
  const counts = collector.counts();
  const entries = Object.entries(counts);
  $("count-list").innerHTML = entries.length
    ? entries
        .map(([l, n]) => `<li><span>${l}</span><span>${n} <button data-del="${l}" title="Delete">✕</button></span></li>`)
        .join("")
    : `<li class="muted">No samples yet</li>`;
  $("count-list").querySelectorAll("button[data-del]").forEach((b) =>
    b.addEventListener("click", () => { collector.removeLabel(b.dataset.del); renderCounts(); })
  );
}

function renderPresets() {
  const presets = new Set([...classifiers.rules.labels, ...Object.keys(collector.counts())]);
  $("label-presets").innerHTML = [...presets].map((l) => `<option value="${l}">`).join("");
}

$("record-btn").addEventListener("click", () => {
  const secs = Math.max(1, Math.min(10, +$("duration-input").value || 3));
  collector.start($("label-input").value, secs * 1000, performance.now());
});
$("export-btn").addEventListener("click", () => collector.exportJSON());
$("clear-btn").addEventListener("click", () => {
  if (confirm("Delete all recorded samples from this browser? Export first if you want to keep them.")) {
    collector.clear();
    renderCounts();
  }
});
$("import-input").addEventListener("change", async (e) => {
  await collector.importFiles(e.target.files);
  e.target.value = "";
  renderCounts();
  renderPresets();
});

$("box-mode").addEventListener("change", (e) => (blurBox.mode = e.target.value));
$("box-clear").addEventListener("click", () => blurBox.clear());
window.addEventListener("keydown", (e) => { if (e.key === "c" && e.target.tagName !== "INPUT") blurBox.clear(); });

renderSpellList();
renderCounts();
renderPresets();

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
const toCanvas = (p) => ({ x: (1 - p.x) * canvas.width, y: p.y * canvas.height }); // mirrored

async function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
  lastFrameTime = now;
  if (dt > 0) fpsSmoothed = fpsSmoothed * 0.9 + (1 / dt) * 0.1;

  if (busy || video.readyState < 2) return;
  busy = true;
  try {
    let hands = [];
    let trackMs = 0, clfMs = 0;

    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      const t0 = performance.now();
      const res = landmarker.detectForVideo(video, now);
      trackMs = performance.now() - t0;
      const handed = res.handedness ?? res.handednesses ?? [];
      hands = (res.landmarks ?? []).map((lm, i) => ({
        lm,
        label: handed[i]?.[0]?.categoryName ?? (i === 0 ? "Right" : "Left"),
      }));
    } else {
      // no new camera frame yet (display refresh > camera fps): keep animating
      effects.update(dt);
      render(lastHands);
      return;
    }
    lastHands = hands;
    const hand = hands[0] ?? null; // sign classification uses the first hand

    const aspect = canvas.width / canvas.height;
    let pred = { label: "none", confidence: 0 };

    if (hand) {
      const features = toFeatures(hand.lm, hand.label, aspect);
      if (mode === "collect") collector.addFrame(features, hand.lm, hand.label, aspect);
      const t1 = performance.now();
      pred = await activeClf.predict({ landmarks: hand.lm, features, aspect });
      clfMs = performance.now() - t1;
    }

    // Collection status
    if (mode === "collect") {
      const status = collector.tick(now);
      if (status) {
        effects.banner.textContent = status;
        effects.banner.classList.add("show");
        if (status.startsWith("Done")) {
          setTimeout(() => effects.banner.classList.remove("show"), 800);
          renderCounts();
          renderPresets();
        }
      }
    }

    // Play mode: blur box, drawing, spells
    if (mode === "play") {
      // per-hand pinch detection with hysteresis
      const dupLabels = hands.length === 2 && hands[0].label === hands[1].label;
      const keys = hands.map((h, i) => (dupLabels ? `${h.label}${i}` : h.label));
      const nextMemory = {};
      const pinches = hands.map((h, i) => {
        const p = isPinching(h.lm, aspect, !!pinchMemory[keys[i]]);
        nextMemory[keys[i]] = p;
        return p;
      });
      pinchMemory = nextMemory;
      const anyPinch = pinches.some(Boolean);

      // Two-hand pinch → blur box
      const twoHand = $("box-toggle").checked && hands.length === 2 && pinches[0] && pinches[1];
      const boxEvent = blurBox.update(
        twoHand ? hands.map((h) => toCanvas(pinchPoint(h.lm))) : null,
        now / 1000
      );
      if (boxEvent === "cleared") effects.showBanner("Blur cleared");

      // Single-hand pinch → air drawing
      const pinchCount = pinches.filter(Boolean).length;
      const drawIdx = pinchCount === 1 && !blurBox.active ? pinches.indexOf(true) : -1;
      drawHoldFrames = drawIdx >= 0 ? drawHoldFrames + 1 : 0;
      const drawing = $("draw-toggle").checked && drawIdx >= 0 && drawHoldFrames >= DRAW_START_FRAMES;
      const pen = drawing ? toCanvas(pinchPoint(hands[drawIdx].lm)) : null;
      const shape = airDraw.update(drawing, pen, dt, now / 1000);
      if (shape?.shape === "circle") {
        effects.portal(shape.x, shape.y, shape.r);
        effects.showBanner("Portal");
      }
      if (!anyPinch) {
        const spell = spells.update(pred.label, now);
        if (spell && hand) {
          const c = toCanvas(palmCenter(hand.lm));
          effects.cast(spell, c.x, c.y);
        }
      }
    }

    hud.sign.textContent = hand ? pred.label : "no hand";
    hud.conf.textContent = hand ? `${(pred.confidence * 100).toFixed(0)}%` : "-";
    hud.seq.textContent = spells.sequence.join(" → ") || "-";
    hud.fps.textContent = fpsSmoothed.toFixed(0);
    hud.ms.textContent = `${trackMs.toFixed(1)} / ${clfMs.toFixed(2)} ms`;

    effects.update(dt);
    render(hands);
  } catch (e) {
    console.error(e);
  } finally {
    busy = false;
  }
}

function render(hands) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  blurBox.draw(ctx, video);
  if ($("debug-toggle").checked) for (const h of hands) drawSkeleton(h.lm);
  airDraw.draw(ctx);
  effects.draw();
}

function drawSkeleton(lm) {
  ctx.save();
  ctx.strokeStyle = "rgba(124,92,255,0.9)";
  ctx.lineWidth = 3;
  for (const [a, b] of HAND_CONNECTIONS) {
    const pa = toCanvas(lm[a]), pb = toCanvas(lm[b]);
    ctx.beginPath();
    ctx.moveTo(pa.x, pa.y);
    ctx.lineTo(pb.x, pb.y);
    ctx.stroke();
  }
  ctx.fillStyle = "#fff";
  for (const p of lm) {
    const c = toCanvas(p);
    ctx.beginPath();
    ctx.arc(c.x, c.y, 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}
