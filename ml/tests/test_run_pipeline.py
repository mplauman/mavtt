from __future__ import annotations

from pathlib import Path

import pytest
import torch.nn as nn
from PIL import Image

import scripts.train_grid as train_grid_mod
from mavtt_ml.version import model_version
from scripts.run_pipeline import main as pipeline_main


def test_run_pipeline_trains_gates_and_promotes_locally(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    dummy_heatmap_net_cls: type[nn.Module],
) -> None:
    monkeypatch.setattr(train_grid_mod, "GridHeatmapNet", dummy_heatmap_net_cls)

    maps_dir = tmp_path / "maps"
    maps_dir.mkdir()
    for name in ("m1", "m2"):
        Image.new("RGB", (256, 256)).save(maps_dir / f"{name}.png")
        (maps_dir / f"{name}.yml").write_text(
            "source: counted\ncols: 8\nrows: 8\n", encoding="utf-8"
        )

    out_dir = tmp_path / "out"
    code = pipeline_main(
        [
            "--maps-dir",
            str(maps_dir),
            "--out-dir",
            str(out_dir),
            "--no-pretrained",
            "--epochs",
            "1",
            "--steps-per-epoch",
            "1",
            "--batch-size",
            "2",
            "--crop-size",
            "128",
            "--max-harmonic-rate",
            "1.0",
        ]
    )

    assert code == 0
    contract, day = model_version().split("-", 1)
    bundle_dir = out_dir / "promoted" / contract / day
    assert (out_dir / "train" / "grid_estimator.onnx").is_file()
    assert (bundle_dir / "grid_estimator.onnx").is_file()
    assert (bundle_dir / "eval_metrics.json").is_file()
    assert (bundle_dir / "model_card.md").is_file()
