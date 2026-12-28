"""ONNX export and PyTorch/ONNX Runtime parity verification."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch
import torch.nn as nn

from mavtt_ml.model import GridHeatmapNet
from mavtt_ml.version import MODEL_CONTRACT, model_version


class _ProbWrapper(nn.Module):
    def __init__(self, model: GridHeatmapNet) -> None:
        super().__init__()
        self.model = model

    def forward(self, rgb: torch.Tensor) -> torch.Tensor:
        return torch.sigmoid(self.model(rgb))


def export_to_onnx(
    model: GridHeatmapNet,
    out_path: Path,
    *,
    input_size: int = 512,
    opset: int = 18,
    version: str | None = None,
    dynamo: bool = False,
) -> Path:
    """Export ``model`` (with sigmoid probabilities) to ``out_path``."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    wrapper = _ProbWrapper(model).cpu().eval()
    dummy = torch.zeros(1, 3, input_size, input_size, dtype=torch.float32)

    if dynamo:
        batch = torch.export.Dim("batch", min=1)
        height = torch.export.Dim("height", min=32)
        width = torch.export.Dim("width", min=32)
        torch.onnx.export(
            wrapper,
            (dummy,),
            str(out_path),
            input_names=["rgb"],
            output_names=["hvj"],
            dynamic_shapes={"rgb": {0: batch, 2: height, 3: width}},
            opset_version=opset,
            dynamo=True,
        )
    else:
        torch.onnx.export(
            wrapper,
            (dummy,),
            str(out_path),
            input_names=["rgb"],
            output_names=["hvj"],
            dynamic_axes={
                "rgb": {0: "batch", 2: "height", 3: "width"},
                "hvj": {0: "batch", 2: "height", 3: "width"},
            },
            opset_version=opset,
            dynamo=False,
        )

    resolved_version = version if version is not None else model_version()
    onnx_model = onnx.load(str(out_path))
    meta = {entry.key: entry.value for entry in onnx_model.metadata_props}
    meta["model_version"] = resolved_version
    meta["model_contract"] = MODEL_CONTRACT
    del onnx_model.metadata_props[:]
    for key, value in meta.items():
        entry = onnx_model.metadata_props.add()
        entry.key = key
        entry.value = value
    onnx.save(onnx_model, str(out_path))
    return out_path


def verify_onnx_parity(
    model: GridHeatmapNet,
    onnx_path: Path,
    *,
    input_size: int = 256,
    atol: float = 1e-4,
) -> float:
    """Verify ONNX Runtime output matches PyTorch within ``atol``."""
    model_cpu = model.cpu().eval()
    rng = np.random.default_rng(0)
    x_np = rng.random((1, 3, input_size, input_size), dtype=np.float32)

    with torch.no_grad():
        pt_out = model_cpu.predict_probs(torch.from_numpy(x_np)).numpy()

    session = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    ort_out = session.run(["hvj"], {"rgb": x_np})[0]

    max_diff = float(np.max(np.abs(pt_out - ort_out)))
    if max_diff > atol:
        raise AssertionError(
            f"ONNX parity mismatch: max_abs_diff={max_diff:.6f} > atol={atol}"
        )
    return max_diff
