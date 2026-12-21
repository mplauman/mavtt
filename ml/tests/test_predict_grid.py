from __future__ import annotations

from pathlib import Path

import pytest
from PIL import Image

from mavtt_ml.export_onnx import export_to_onnx
from mavtt_ml.model import GridHeatmapNet
from scripts.predict_grid import main as predict_main


def test_predict_grid_runs_onnx_and_writes_diagnostics(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    model = GridHeatmapNet("mobilenetv3_small_100", pretrained=False)
    onnx_path = export_to_onnx(model, tmp_path / "grid_estimator.onnx", input_size=128)

    img_path = tmp_path / "new_map.png"
    Image.new("RGB", (256, 256), color=(120, 120, 120)).save(img_path)
    out_dir = tmp_path / "predict"

    code = predict_main(
        [
            str(img_path),
            "--model",
            str(onnx_path),
            "--out-dir",
            str(out_dir),
            "--size",
            "128",
        ]
    )

    assert code == 0
    assert "new_map.png (256x256):" in capsys.readouterr().out
    assert (out_dir / "new_map_pred.png").is_file()
    assert (out_dir / "new_map_solver.png").is_file()


def test_predict_grid_errors_when_model_missing(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    img_path = tmp_path / "map.png"
    Image.new("RGB", (64, 64)).save(img_path)

    code = predict_main([str(img_path), "--model", str(tmp_path / "missing.onnx")])
    assert code == 1
    assert "missing.onnx" in capsys.readouterr().err
