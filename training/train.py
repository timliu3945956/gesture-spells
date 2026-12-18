"""
Train a hand-sign classifier on landmark features exported from the
Gesture Spells web app, evaluate it against a k-NN baseline, and export
an ONNX model the browser can run.

Usage:
    python train.py data/*.json
    python train.py data/*.json --group-by-file   # hold out whole recording
                                                   # files (e.g. one per person)
Outputs (default):
    ../web/model/gesture.onnx
    ../web/model/labels.json
    reports/metrics.json, reports/confusion_matrix.png
"""

from __future__ import annotations

import argparse
import glob
import json
import random
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
from sklearn.metrics import classification_report, confusion_matrix, f1_score
from sklearn.model_selection import GroupShuffleSplit, train_test_split
from sklearn.neighbors import KNeighborsClassifier

FEATURE_SIZE = 63
HERE = Path(__file__).resolve().parent


# ---------------------------------------------------------------------------
# Data
# ---------------------------------------------------------------------------
def load_dataset(patterns: list[str]):
    files = sorted({f for p in patterns for f in glob.glob(p)})
    if not files:
        raise SystemExit(f"No files matched: {patterns}")
    X, y, groups = [], [], []
    for gi, path in enumerate(files):
        data = json.loads(Path(path).read_text())
        for s in data["samples"]:
            if len(s["features"]) != FEATURE_SIZE:
                continue
            X.append(s["features"])
            y.append(s["label"])
            groups.append(gi)
    print(f"Loaded {len(X)} samples from {len(files)} file(s)")
    return np.asarray(X, np.float32), np.asarray(y), np.asarray(groups), files


def augment(batch: torch.Tensor) -> torch.Tensor:
    """Small in-plane rotation, scale jitter and noise on normalized landmarks."""
    n = batch.shape[0]
    pts = batch.view(n, 21, 3)
    theta = (torch.rand(n) - 0.5) * (2 * np.pi * 15 / 180)  # +/- 15 degrees
    c, s = torch.cos(theta), torch.sin(theta)
    x, yy = pts[..., 0], pts[..., 1]
    xr = c[:, None] * x - s[:, None] * yy
    yr = s[:, None] * x + c[:, None] * yy
    pts = torch.stack([xr, yr, pts[..., 2]], dim=-1)
    pts = pts * (0.9 + 0.2 * torch.rand(n, 1, 1))
    pts = pts + 0.01 * torch.randn_like(pts)
    return pts.reshape(n, FEATURE_SIZE)


# ---------------------------------------------------------------------------
# Model
# ---------------------------------------------------------------------------
class GestureMLP(nn.Module):
    def __init__(self, n_classes: int, hidden: int = 128, dropout: float = 0.2):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(FEATURE_SIZE, hidden), nn.ReLU(), nn.Dropout(dropout),
            nn.Linear(hidden, hidden // 2), nn.ReLU(), nn.Dropout(dropout),
            nn.Linear(hidden // 2, n_classes),
        )

    def forward(self, x):
        return self.net(x)


def train_mlp(Xtr, ytr, Xva, yva, n_classes, epochs, lr, seed):
    torch.manual_seed(seed)
    model = GestureMLP(n_classes)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs)
    loss_fn = nn.CrossEntropyLoss(label_smoothing=0.05)

    Xtr_t, ytr_t = torch.from_numpy(Xtr), torch.from_numpy(ytr).long()
    Xva_t = torch.from_numpy(Xva)
    best_state, best_f1 = None, -1.0
    bs = 128

    for epoch in range(1, epochs + 1):
        model.train()
        perm = torch.randperm(len(Xtr_t))
        total = 0.0
        for i in range(0, len(perm), bs):
            idx = perm[i:i + bs]
            xb = augment(Xtr_t[idx])
            loss = loss_fn(model(xb), ytr_t[idx])
            opt.zero_grad()
            loss.backward()
            opt.step()
            total += loss.item() * len(idx)
        sched.step()

        model.eval()
        with torch.no_grad():
            pred = model(Xva_t).argmax(1).numpy()
        f1 = f1_score(yva, pred, average="macro")
        if f1 > best_f1:
            best_f1 = f1
            best_state = {k: v.clone() for k, v in model.state_dict().items()}
        if epoch % 10 == 0 or epoch == 1:
            print(f"  epoch {epoch:3d}  loss {total / len(Xtr_t):.4f}  val macro-F1 {f1:.3f}")

    model.load_state_dict(best_state)
    model.eval()
    return model


# ---------------------------------------------------------------------------
# Export
# ---------------------------------------------------------------------------
def export_onnx(model: nn.Module, path: Path):
    path.parent.mkdir(parents=True, exist_ok=True)
    dummy = torch.zeros(1, FEATURE_SIZE)
    kwargs = dict(
        input_names=["input"],
        output_names=["logits"],
        dynamic_axes={"input": {0: "batch"}, "logits": {0: "batch"}},
        opset_version=17,
    )
    import warnings
    warnings.filterwarnings("ignore", category=DeprecationWarning)
    try:
        torch.onnx.export(model, dummy, str(path), dynamo=False, **kwargs)
    except TypeError:  # older torch without the `dynamo` argument
        torch.onnx.export(model, dummy, str(path), **kwargs)


def verify_onnx(model: nn.Module, path: Path, X: np.ndarray):
    try:
        import onnxruntime as ort
    except ImportError:
        print("onnxruntime not installed; skipping ONNX parity check")
        return
    sess = ort.InferenceSession(str(path))
    onnx_out = sess.run(None, {"input": X[:64]})[0]
    with torch.no_grad():
        torch_out = model(torch.from_numpy(X[:64])).numpy()
    diff = float(np.abs(onnx_out - torch_out).max())
    print(f"ONNX parity check: max |torch - onnx| = {diff:.2e}")
    assert diff < 1e-4, "ONNX output does not match PyTorch"


def save_confusion_png(cm, labels, path: Path):
    try:
        import matplotlib
        matplotlib.use("Agg")
        import matplotlib.pyplot as plt
    except ImportError:
        return
    fig, ax = plt.subplots(figsize=(1 + 0.7 * len(labels), 1 + 0.6 * len(labels)))
    ax.imshow(cm, cmap="Purples")
    ax.set_xticks(range(len(labels)), labels, rotation=45, ha="right")
    ax.set_yticks(range(len(labels)), labels)
    for i in range(len(labels)):
        for j in range(len(labels)):
            ax.text(j, i, cm[i, j], ha="center", va="center",
                    color="white" if cm[i, j] > cm.max() / 2 else "black", fontsize=9)
    ax.set_xlabel("Predicted")
    ax.set_ylabel("True")
    ax.set_title("Gesture MLP: test confusion matrix")
    fig.tight_layout()
    fig.savefig(path, dpi=150)
    plt.close(fig)


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("data", nargs="+", help="JSON files exported from the web app (globs OK)")
    ap.add_argument("--out-dir", default=str(HERE.parent / "web" / "model"))
    ap.add_argument("--report-dir", default=str(HERE / "reports"))
    ap.add_argument("--epochs", type=int, default=80)
    ap.add_argument("--lr", type=float, default=2e-3)
    ap.add_argument("--test-size", type=float, default=0.2)
    ap.add_argument("--threshold", type=float, default=0.7,
                    help="min softmax confidence in the browser; below it -> 'none'")
    ap.add_argument("--group-by-file", action="store_true",
                    help="split train/test by recording file (tests generalization to new people/sessions)")
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    random.seed(args.seed)
    np.random.seed(args.seed)

    X, y_str, groups, files = load_dataset(args.data)
    labels = sorted(set(y_str))
    if len(labels) < 2:
        raise SystemExit("Need at least 2 gesture labels to train.")
    label_to_id = {l: i for i, l in enumerate(labels)}
    y = np.array([label_to_id[l] for l in y_str])
    print("Class counts:", {l: int((y_str == l).sum()) for l in labels})

    # --- split -------------------------------------------------------------
    if args.group_by_file and len(files) > 1:
        gss = GroupShuffleSplit(n_splits=1, test_size=args.test_size, random_state=args.seed)
        tr_idx, te_idx = next(gss.split(X, y, groups))
        print(f"Group split: {len(set(groups[tr_idx]))} train file(s), {len(set(groups[te_idx]))} test file(s)")
    else:
        tr_idx, te_idx = train_test_split(np.arange(len(X)), test_size=args.test_size,
                                          stratify=y, random_state=args.seed)
    Xtr, Xte, ytr, yte = X[tr_idx], X[te_idx], y[tr_idx], y[te_idx]
    # validation split carved from train for model selection
    Xtr2, Xva, ytr2, yva = train_test_split(Xtr, ytr, test_size=0.15, stratify=ytr, random_state=args.seed)

    # --- baseline ------------------------------------------------------------
    knn = KNeighborsClassifier(n_neighbors=7).fit(Xtr, ytr)
    knn_pred = knn.predict(Xte)
    knn_f1 = f1_score(yte, knn_pred, average="macro")
    knn_acc = float((knn_pred == yte).mean())
    print(f"\nk-NN baseline   acc {knn_acc:.3f}  macro-F1 {knn_f1:.3f}")

    # --- MLP -----------------------------------------------------------------
    print("\nTraining MLP…")
    model = train_mlp(Xtr2, ytr2, Xva, yva, len(labels), args.epochs, args.lr, args.seed)
    with torch.no_grad():
        mlp_pred = model(torch.from_numpy(Xte)).argmax(1).numpy()
    mlp_f1 = f1_score(yte, mlp_pred, average="macro")
    mlp_acc = float((mlp_pred == yte).mean())
    print(f"\nMLP             acc {mlp_acc:.3f}  macro-F1 {mlp_f1:.3f}\n")
    print(classification_report(yte, mlp_pred, labels=range(len(labels)), target_names=labels, digits=3,
                                zero_division=0))

    # CPU latency (per single sample, like the browser)
    with torch.no_grad():
        x1 = torch.from_numpy(Xte[:1])
        for _ in range(20):
            model(x1)
        t0 = time.perf_counter()
        for _ in range(500):
            model(x1)
        latency_ms = (time.perf_counter() - t0) / 500 * 1000
    print(f"PyTorch CPU latency: {latency_ms:.3f} ms / sample")

    # --- export --------------------------------------------------------------
    out_dir = Path(args.out_dir)
    onnx_path = out_dir / "gesture.onnx"
    export_onnx(model, onnx_path)
    verify_onnx(model, onnx_path, Xte)
    (out_dir / "labels.json").write_text(json.dumps(
        {"labels": labels, "threshold": args.threshold, "featureSize": FEATURE_SIZE}, indent=2))
    print(f"Exported {onnx_path} and labels.json")

    # --- reports -------------------------------------------------------------
    rep = Path(args.report_dir)
    rep.mkdir(parents=True, exist_ok=True)
    cm = confusion_matrix(yte, mlp_pred, labels=range(len(labels)))
    save_confusion_png(cm, labels, rep / "confusion_matrix.png")
    (rep / "metrics.json").write_text(json.dumps({
        "labels": labels,
        "n_train": int(len(Xtr)), "n_test": int(len(Xte)),
        "split": "group_by_file" if args.group_by_file else "stratified_random",
        "knn": {"accuracy": knn_acc, "macro_f1": float(knn_f1)},
        "mlp": {"accuracy": mlp_acc, "macro_f1": float(mlp_f1)},
        "mlp_cpu_latency_ms": latency_ms,
        "confusion_matrix": cm.tolist(),
    }, indent=2))
    print(f"Reports written to {rep}/")


if __name__ == "__main__":
    main()
