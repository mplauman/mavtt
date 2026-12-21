"""Post-training ONNX INT8 quantization helper."""

from __future__ import annotations

from pathlib import Path

from onnxruntime.quantization import QuantType, quantize_dynamic


def quantize_onnx_int8(fp32_path: Path, out_path: Path) -> Path:
    """Apply dynamic INT8 weight quantization to ``fp32_path``."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    quantize_dynamic(
        model_input=str(fp32_path),
        model_output=str(out_path),
        weight_type=QuantType.QInt8,
    )
    return out_path
