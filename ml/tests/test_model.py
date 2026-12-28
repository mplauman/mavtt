from __future__ import annotations

from datetime import date
from pathlib import Path

import onnx
import torch
import torch.nn as nn

from mavtt_ml.export_onnx import export_to_onnx, verify_onnx_parity
from mavtt_ml.model import GridHeatmapNet
from mavtt_ml.train import heatmap_loss
from mavtt_ml.version import MODEL_CONTRACT, model_version


def test_model_forward_and_tiny_train_step() -> None:
    torch.manual_seed(0)
    model = GridHeatmapNet("mobilenetv3_small_100", pretrained=False)
    x = torch.rand(2, 3, 128, 128)
    target = torch.zeros(2, 3, 128, 128)
    target[:, :, ::16, :] = 1.0

    opt = torch.optim.AdamW(model.parameters(), lr=1e-2)
    loss0 = float(heatmap_loss(model(x), target).item())
    for _ in range(3):
        opt.zero_grad()
        loss = heatmap_loss(model(x), target)
        loss.backward()
        opt.step()
    loss1 = float(heatmap_loss(model(x), target).item())

    assert model(x).shape == (2, 3, 128, 128)
    assert loss1 < loss0


def test_onnx_export_and_parity(
    tmp_path: Path, dummy_heatmap_net_cls: type[nn.Module]
) -> None:
    model = dummy_heatmap_net_cls()
    onnx_path = export_to_onnx(model, tmp_path / "grid_estimator.onnx", input_size=64)

    assert onnx_path.is_file()
    max_diff = verify_onnx_parity(model, onnx_path, input_size=128, atol=1e-4)
    assert max_diff < 1e-4

    meta = {e.key: e.value for e in onnx.load(str(onnx_path)).metadata_props}
    assert meta["model_version"] == model_version()
    assert model_version(date(2026, 12, 21)) == f"{MODEL_CONTRACT}-20261221"
    assert meta["model_contract"] == MODEL_CONTRACT
