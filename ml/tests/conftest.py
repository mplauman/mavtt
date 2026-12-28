from __future__ import annotations

from pathlib import Path

import numpy as np
import onnx
import pytest
import torch
import torch.nn as nn
import torch.nn.functional as F
from onnx import TensorProto, helper

from mavtt_ml.version import MODEL_CONTRACT, model_version


class _DummyHeatmapNet(nn.Module):
    """Minimal Conv+BN+SiLU+upsample network matching GridHeatmapNet's interface."""

    def __init__(
        self,
        backbone_name: str = "dummy",
        *,
        pretrained: bool = False,
        decoder_channels: int = 8,
    ) -> None:
        super().__init__()
        self.backbone_name = backbone_name
        self.net = nn.Sequential(
            nn.Conv2d(
                3, decoder_channels, kernel_size=3, stride=2, padding=1, bias=False
            ),
            nn.BatchNorm2d(decoder_channels),
            nn.SiLU(inplace=True),
            nn.Conv2d(decoder_channels, 3, kernel_size=1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return F.interpolate(
            self.net(x), size=x.shape[-2:], mode="bilinear", align_corners=False
        )

    @torch.no_grad()
    def predict_probs(self, x: torch.Tensor) -> torch.Tensor:
        return torch.sigmoid(self(x))


@pytest.fixture(scope="session")
def dummy_heatmap_net_cls() -> type[nn.Module]:
    """Return a tiny drop-in replacement for GridHeatmapNet in tests."""
    return _DummyHeatmapNet


@pytest.fixture(scope="session")
def dummy_onnx_path(tmp_path_factory: pytest.TempPathFactory) -> Path:
    """Build a minimal valid ``hvj`` ONNX model once per test session."""
    weights = np.zeros((3, 3, 1, 1), dtype=np.float32)
    bias = np.zeros((3,), dtype=np.float32)
    w_init = helper.make_tensor(
        "conv.weight", TensorProto.FLOAT, [3, 3, 1, 1], weights.ravel().tolist()
    )
    b_init = helper.make_tensor("conv.bias", TensorProto.FLOAT, [3], bias.tolist())

    conv = helper.make_node(
        "Conv",
        inputs=["rgb", "conv.weight", "conv.bias"],
        outputs=["logits"],
        kernel_shape=[1, 1],
    )
    sig = helper.make_node("Sigmoid", inputs=["logits"], outputs=["hvj"])

    inp = helper.make_tensor_value_info(
        "rgb", TensorProto.FLOAT, ["batch", 3, "height", "width"]
    )
    out = helper.make_tensor_value_info(
        "hvj", TensorProto.FLOAT, ["batch", 3, "height", "width"]
    )
    graph = helper.make_graph(
        [conv, sig], "dummy_hvj", [inp], [out], initializer=[w_init, b_init]
    )
    model = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 18)])
    model.ir_version = 9
    for key, value in [
        ("model_version", model_version()),
        ("model_contract", MODEL_CONTRACT),
    ]:
        entry = model.metadata_props.add()
        entry.key = key
        entry.value = value

    out_path = tmp_path_factory.mktemp("onnx") / "dummy_grid_estimator.onnx"
    onnx.save(model, str(out_path))
    return out_path
