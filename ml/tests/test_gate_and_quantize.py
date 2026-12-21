from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
import torch
from PIL import Image

from mavtt_ml.dataset import GridLabel, MapSample
from mavtt_ml.export_onnx import export_to_onnx
from mavtt_ml.gate import GateMetrics, check_regression_gate
from mavtt_ml.manifest import load_manifest, mix_replay_samples
from mavtt_ml.model import GridHeatmapNet
from mavtt_ml.quantize import quantize_onnx_int8
from mavtt_ml.train import heatmap_loss
from mavtt_ml.version import model_version
from scripts.gate_model import main as gate_main


def test_load_manifest_and_replay_mixing(tmp_path: Path) -> None:
    Image.new("RGB", (320, 240)).save(tmp_path / "grid.png")
    Image.new("RGB", (320, 240)).save(tmp_path / "title.png")
    manifest = tmp_path / "manifest.json"
    manifest.write_text(
        json.dumps(
            [
                {
                    "map_id": "m1",
                    "map_group_id": "g1",
                    "path": "grid.png",
                    "width": 320,
                    "height": 240,
                    "dx": 20.0,
                    "dy": 20.0,
                    "ox": 0.0,
                    "oy": 0.0,
                    "status": "aligned",
                    "split": "val",
                },
                {
                    "map_id": "m2",
                    "map_group_id": "g2",
                    "path": "title.png",
                    "width": 320,
                    "height": 240,
                    "status": "no_valid_grid",
                    "split": "val",
                },
            ]
        ),
        encoding="utf-8",
    )

    gridded, negatives, splits = load_manifest(manifest)
    assert len(gridded) == 1
    assert len(negatives) == 1
    assert splits == {"g1": "val", "g2": "val"}

    new_s = [
        MapSample(tmp_path / f"n{i}.png", 100, 100, GridLabel(10, 10, 0, 0), f"n{i}")
        for i in range(4)
    ]
    old_s = [
        MapSample(tmp_path / f"o{i}.png", 100, 100, GridLabel(10, 10, 0, 0), f"o{i}")
        for i in range(10)
    ]
    mixed = mix_replay_samples(new_s, old_s, replay_ratio=0.33, seed=0)
    assert len(mixed) == 6


def test_quantize_onnx_int8_runs_inference(tmp_path: Path) -> None:
    model = GridHeatmapNet("mobilenetv3_small_100", pretrained=False)
    fp32 = export_to_onnx(model, tmp_path / "model.onnx", input_size=128)
    int8 = quantize_onnx_int8(fp32, tmp_path / "model.int8.onnx")

    assert int8.is_file()
    session = ort.InferenceSession(str(int8), providers=["CPUExecutionProvider"])
    x = np.zeros((1, 3, 128, 128), dtype=np.float32)
    out = session.run(["hvj"], {"rgb": x})[0]
    assert out.shape == (1, 3, 128, 128)


def test_distillation_loss_runs() -> None:
    logits = torch.zeros(1, 3, 32, 32, requires_grad=True)
    target = torch.ones(1, 3, 32, 32)
    teacher_probs = torch.full((1, 3, 32, 32), 0.5)
    loss = heatmap_loss(logits, target, teacher_probs=teacher_probs, distill_weight=0.5)
    loss.backward()
    assert logits.grad is not None


def test_check_regression_gate_and_cli(tmp_path: Path) -> None:
    base = GateMetrics(0.5, 0.5, 0.3, 0.3, 0.05, 0.02, 0.8, 10, 5)
    good = GateMetrics(0.4, 0.4, 0.2, 0.2, 0.05, 0.02, 0.82, 10, 5)
    bad = GateMetrics(2.0, 2.0, 0.2, 0.2, 0.40, 0.30, 0.50, 10, 5)

    assert check_regression_gate(good, baseline=base) == []
    failures = check_regression_gate(bad, baseline=base)
    assert len(failures) >= 3

    # End-to-end CLI with permissive threshold on untrained dummy model.
    model = GridHeatmapNet("mobilenetv3_small_100", pretrained=False)
    onnx_path = export_to_onnx(model, tmp_path / "cand.onnx", input_size=128)
    maps_dir = tmp_path / "maps"
    maps_dir.mkdir()
    for name in ("m1", "m2"):
        Image.new("RGB", (256, 256)).save(maps_dir / f"{name}.png")
        (maps_dir / f"{name}.yml").write_text(
            "source: counted\ncols: 8\nrows: 8\n", encoding="utf-8"
        )
    promote_dir = tmp_path / "promoted"

    code = gate_main(
        [
            str(onnx_path),
            "--maps-dir",
            str(maps_dir),
            "--promote-dir",
            str(promote_dir),
            "--eval-size",
            "128",
            "--max-harmonic-rate",
            "1.0",
        ]
    )
    assert code == 0
    contract, day = model_version().split("-", 1)
    bundle_dir = promote_dir / contract / day
    assert (bundle_dir / "cand.onnx").is_file()
    assert (bundle_dir / "eval_metrics.json").is_file()
    assert (bundle_dir / "model_card.md").is_file()
