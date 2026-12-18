# Gesture Spells

Real-time hand-sign recognition in the browser. Perform a sequence of hand signs (fist → open palm) to cast a spell effect, or pinch and draw a circle in the air to open a portal. Everything runs client-side, so no video leaves the user's device.

**Pipeline:** webcam → MediaPipe Hand Landmarker (21 3-D landmarks) → normalized 63-D feature vector → classifier → debounced spell-sequence engine → canvas particle effects

There are three interchangeable classifiers, which also serve as an evaluation story:

| Classifier | How it works | Needs data? |
|---|---|---|
| Rules | Finger-extension heuristics | No, works instantly |
| k-NN | Nearest neighbors over samples you record in the browser | Yes, in-browser |
| Trained MLP | PyTorch model → ONNX → ONNX Runtime Web | Yes, `train.py` |

## Quick start

```bash
python run.py        # starts the server and opens the page in your browser
```
On Windows you can also double-click `run.bat`. Then click **Start camera**. Press Ctrl+C in the terminal to stop the server.

Camera access only works on `https://` or `localhost`. Opening `index.html` directly from disk won't work.

The default spells work immediately with the Rules classifier:

| Spell | Signs |
|---|---|
| Fireball | fist → open_palm |
| Lightning | point → peace |
| Shield | rock 🤘 → open_palm |
| Meteor | peace → fist → open_palm |
| Nice! | thumbs_up |
| Portal | pinch thumb + index and draw a circle |
| Blur box | pinch with **both** hands and stretch a rectangle; release to lock it, pinch hands together to clear (or press `C`) |

## Train your own model

1. **Collect.** Open the **Collect data** tab, type a label (e.g. `open_palm`), and hit Record. Move, tilt and vary distance while recording. Aim for 300+ samples per class, and record a `none` class of random hand movement so the model learns to reject non-gestures. Custom labels are fine: invent your own hand seals.
2. **Export.** Click **Export JSON** and save the files into `training/data/`. Ideally use one file per person or session, and have a few friends record too.
3. **Train.**
   ```bash
   cd training
   python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
   pip install -r requirements.txt
   python train.py data/*.json                  # random stratified split
   python train.py data/*.json --group-by-file  # hold out whole sessions/people (the honest number)
   ```
   This writes `web/model/gesture.onnx` and `web/model/labels.json`, plus `training/reports/metrics.json` and `confusion_matrix.png`. The script compares the MLP to a k-NN baseline, reports macro-F1 and CPU latency, and checks that the ONNX output matches PyTorch.
4. **Use it.** Reload the page and pick **Trained PyTorch model (ONNX)**. Edit `web/js/spells.js` so spell sequences use your labels.

## Deploy

`web/` is a fully static site, so any static host works over HTTPS:

- **On your portfolio site:** copy `web/` to a subfolder (e.g. `/projects/gesture-spells/`). All paths are relative.
- **GitHub Pages:** push the repo and serve the `web/` folder (or move its contents to `docs/`).
- **Netlify / Vercel / Cloudflare Pages:** set the publish directory to `web`, with no build step.

MediaPipe, its hand model, and ONNX Runtime Web load from public CDNs (jsdelivr, storage.googleapis.com). If your site sets a Content-Security-Policy, allow those hosts.

## Customize

- **Spells:** `web/js/spells.js`. Each spell is `{ name, sequence, effect }`. To show a GIF, use `effect: "gif", gif: "assets/your.gif"` and drop the file in `web/assets/`.
- **Effects:** `web/js/effects.js` has a particle system, hex shield, lightning and portal. Add a method to `EffectsLayer` and reference it by name.
- **Blur box:** `BLUR_TUNING` in `web/js/blurbox.js` (blur strength, pixel size, smoothing). Pixelate mode is the fallback on browsers without canvas filter support.
- **Responsiveness:** `stableFrames` (debounce), `windowMs` (time allowed between signs) and `cooldownMs` in `SpellEngine`. Also the `--threshold` flag in `train.py`, the minimum confidence before a prediction counts.

## Project structure

```
web/
  index.html, style.css
  js/main.js         camera, tracking loop, UI
  js/features.js     landmark normalization (shared by collection + inference)
  js/classifiers.js  rules / k-NN / ONNX classifiers
  js/spells.js       spell definitions + sequence engine
  js/effects.js      canvas effects, One Euro smoothing, air-drawing circle detection
  js/blurbox.js      two-hand pinch rectangle with blur / pixelate
  js/collect.js      dataset recording, local persistence, JSON export
  model/             trained model goes here
training/
  train.py           PyTorch training, k-NN baseline, metrics, ONNX export
```

## Design notes (portfolio talking points)

- **No train/serve skew:** features are computed by one JS function for both data collection and live inference, so Python never re-implements normalization.
- **Invariance:** features are wrist-centered, aspect-corrected, scale-normalized, and mirrored for left hands, so one model handles both hands at any distance. Training adds rotation, scale and noise augmentation.
- **Robustness:** a confidence threshold plus a `none` class rejects non-gestures, and the sequence engine requires N stable frames before committing a sign.
- **Honest evaluation:** `--group-by-file` tests on people or sessions the model never saw. Report that number, along with the baseline comparison and confusion matrix.
- **Performance:** the HUD shows FPS plus tracking and classification time per frame. The MLP runs in well under 1 ms.
- **Next steps:** dynamic gestures (sequence models over landmark windows), two-handed signs, and a Godot integration for gesture-cast abilities.
