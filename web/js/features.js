// Feature extraction shared by data collection AND inference.
// Keeping one implementation here guarantees training data and live
// predictions are normalized identically (no train/serve skew).

export const NUM_LANDMARKS = 21;
export const FEATURE_SIZE = NUM_LANDMARKS * 3; // 63

// MediaPipe landmark indices
export const LM = {
  WRIST: 0,
  THUMB_CMC: 1, THUMB_MCP: 2, THUMB_IP: 3, THUMB_TIP: 4,
  INDEX_MCP: 5, INDEX_PIP: 6, INDEX_DIP: 7, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_DIP: 11, MIDDLE_TIP: 12,
  RING_MCP: 13, RING_PIP: 14, RING_DIP: 15, RING_TIP: 16,
  PINKY_MCP: 17, PINKY_PIP: 18, PINKY_DIP: 19, PINKY_TIP: 20,
};

export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

/** Landmark x/y are normalized to image width/height; correct for aspect ratio. */
function toPoint(p, aspect) {
  return [p.x * aspect, p.y, p.z * aspect];
}

export function dist(a, b, aspect = 1) {
  const pa = toPoint(a, aspect);
  const pb = toPoint(b, aspect);
  return Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]);
}

/**
 * Convert 21 landmarks to a translation-, scale- and handedness-invariant
 * 63-D feature vector:
 *   1. aspect-correct coordinates
 *   2. translate so the wrist is the origin
 *   3. mirror left hands so both hands share one feature space
 *   4. scale by the max distance from the wrist
 */
export function toFeatures(landmarks, handLabel, aspect) {
  const pts = landmarks.map((p) => toPoint(p, aspect));
  const [wx, wy, wz] = pts[0];
  let rel = pts.map(([x, y, z]) => [x - wx, y - wy, z - wz]);
  if (handLabel === "Left") rel = rel.map(([x, y, z]) => [-x, y, z]);
  let scale = 0;
  for (const [x, y, z] of rel) scale = Math.max(scale, Math.hypot(x, y, z));
  if (scale < 1e-6) scale = 1;
  const out = new Float32Array(FEATURE_SIZE);
  rel.forEach(([x, y, z], i) => {
    out[i * 3] = x / scale;
    out[i * 3 + 1] = y / scale;
    out[i * 3 + 2] = z / scale;
  });
  return out;
}

/** Heuristic finger-extension states, used by the rule-based baseline. */
export function fingerStates(lm, aspect) {
  const w = lm[LM.WRIST];
  const ext = (tip, pip) => dist(w, lm[tip], aspect) > dist(w, lm[pip], aspect) * 1.12;
  return {
    // Thumb: tip farther from middle-finger MCP than the thumb MCP is.
    thumb: dist(lm[LM.THUMB_TIP], lm[LM.MIDDLE_MCP], aspect) >
           dist(lm[LM.THUMB_MCP], lm[LM.MIDDLE_MCP], aspect) * 1.05,
    index: ext(LM.INDEX_TIP, LM.INDEX_PIP),
    middle: ext(LM.MIDDLE_TIP, LM.MIDDLE_PIP),
    ring: ext(LM.RING_TIP, LM.RING_PIP),
    pinky: ext(LM.PINKY_TIP, LM.PINKY_PIP),
  };
}

/** Rough palm center in normalized image coordinates. */
export function palmCenter(lm) {
  const ids = [0, 5, 9, 13, 17];
  let x = 0, y = 0;
  for (const i of ids) { x += lm[i].x; y += lm[i].y; }
  return { x: x / ids.length, y: y / ids.length };
}

/** Hand size (wrist → middle MCP), aspect-corrected. */
export function handSize(lm, aspect) {
  return dist(lm[LM.WRIST], lm[LM.MIDDLE_MCP], aspect);
}

/**
 * Pinch with hysteresis: it takes a tighter pinch to start drawing than to
 * keep drawing, so the line doesn't flicker on/off at the threshold.
 */
export function isPinching(lm, aspect, wasPinching = false) {
  const ratio = dist(lm[LM.THUMB_TIP], lm[LM.INDEX_TIP], aspect) / handSize(lm, aspect);
  return wasPinching ? ratio < 0.45 : ratio < 0.3;
}

/** Pen position: midway between thumb tip and index tip (more stable than one tip). */
export function pinchPoint(lm) {
  const a = lm[LM.THUMB_TIP], b = lm[LM.INDEX_TIP];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}
